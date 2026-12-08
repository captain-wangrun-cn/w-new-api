package model

import (
	"crypto/rand"
	"errors"
	"math/big"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	LotteryProbabilityTotal          = 10000
	lotteryMaxUserRules              = 1000
	lotteryMaxExcludedPrizes         = 20
	lotteryMaxUsedQuotaWindowSeconds = 3650 * 86400
)

var (
	ErrLotteryUnavailable        = errors.New("Lottery is not available")
	ErrLotteryNotStarted         = errors.New("Lottery has not started")
	ErrLotteryEnded              = errors.New("Lottery has ended")
	ErrLotteryInvalid            = errors.New("Invalid lottery configuration")
	ErrLotterySoldOut            = errors.New("All lottery prizes have been claimed")
	ErrLotteryTicketBalance      = errors.New("Insufficient balance for lottery ticket")
	ErrLotteryMinUsedQuota       = errors.New("Usage requirement not met for this lottery")
	ErrLotteryMinRecentUsedQuota = errors.New("Recent usage requirement not met for this lottery")
)

type Lottery struct {
	Id                           int               `json:"id" gorm:"primaryKey"`
	Name                         string            `json:"name" gorm:"type:varchar(100);not null"`
	Description                  string            `json:"description" gorm:"type:text"`
	StartsAt                     int64             `json:"starts_at" gorm:"bigint;not null"`
	EndsAt                       int64             `json:"ends_at" gorm:"bigint;not null;index"`
	Enabled                      bool              `json:"enabled" gorm:"not null"`
	GuaranteedWin                bool              `json:"guaranteed_win"`
	TicketQuota                  int               `json:"ticket_quota"`
	MinUsedQuota                 int64             `json:"min_used_quota"`
	UsedQuotaWindowSeconds       int64             `json:"used_quota_window_seconds"`
	MinRecentUsedQuota           int64             `json:"min_recent_used_quota"`
	RecentUsedQuotaWindowSeconds int64             `json:"recent_used_quota_window_seconds"`
	BypassUsageForNewUsers       bool              `json:"bypass_usage_for_new_users"`
	CreatedBy                    int               `json:"created_by" gorm:"not null"`
	CreatedAt                    int64             `json:"created_at" gorm:"bigint;not null"`
	DrawCount                    int               `json:"draw_count" gorm:"not null"`
	Prizes                       []LotteryPrize    `json:"prizes" gorm:"foreignKey:LotteryId"`
	Result                       *LotteryDraw      `json:"result,omitempty" gorm:"-"`
	RuleConfig                   string            `json:"-" gorm:"type:text"`
	UserRules                    []LotteryUserRule `json:"user_rules,omitempty" gorm:"-"`
	DrawAvailable                *bool             `json:"draw_available,omitempty" gorm:"-"`
	UserUsedQuota                *int64            `json:"user_used_quota,omitempty" gorm:"-"`
	UserRecentUsedQuota          *int64            `json:"user_recent_used_quota,omitempty" gorm:"-"`
	UsageBypassed                *bool             `json:"usage_bypassed,omitempty" gorm:"-"`
}

type LotteryPrize struct {
	Id          int    `json:"id" gorm:"primaryKey"`
	LotteryId   int    `json:"lottery_id" gorm:"not null;index"`
	Name        string `json:"name" gorm:"type:varchar(100);not null"`
	Quota       int    `json:"quota" gorm:"not null"`
	Quantity    int    `json:"quantity" gorm:"not null"`
	Remaining   int    `json:"remaining" gorm:"not null"`
	Probability int    `json:"probability" gorm:"not null"` // Basis points: 10000 = 100%.
}

type LotteryDraw struct {
	Id           int    `json:"id" gorm:"primaryKey"`
	LotteryId    int    `json:"lottery_id" gorm:"not null;uniqueIndex:idx_lottery_user"`
	UserId       int    `json:"user_id" gorm:"not null;uniqueIndex:idx_lottery_user"`
	PrizeId      int    `json:"prize_id" gorm:"not null"`
	PrizeName    string `json:"prize_name" gorm:"type:varchar(100)"`
	QuotaAwarded int    `json:"quota_awarded" gorm:"not null"`
	QuotaCharged int    `json:"quota_charged"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint;not null"`
	AlreadyDrawn bool   `json:"already_drawn" gorm:"-"`
}

type LotteryUserRule struct {
	UserId           int   `json:"user_id"`
	ForcedPrizeId    int   `json:"forced_prize_id"`
	ExcludedPrizeIds []int `json:"excluded_prize_ids"`
}

func SetLotteryUserRules(id int, rules []LotteryUserRule) error {
	if id <= 0 || len(rules) > lotteryMaxUserRules {
		return ErrLotteryInvalid
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		locked := tx.Model(&Lottery{}).Where("id = ?", id).Update("draw_count", gorm.Expr("draw_count + 0"))
		if locked.Error != nil {
			return locked.Error
		}
		var lottery Lottery
		if err := tx.Preload("Prizes").First(&lottery, id).Error; err != nil {
			return err
		}
		seen := make(map[int]bool, len(rules))
		prizes := make(map[int]bool, len(lottery.Prizes))
		for _, prize := range lottery.Prizes {
			prizes[prize.Id] = true
		}
		userIds := make([]int, 0, len(rules))
		for i := range rules {
			rule := &rules[i]
			if rule.UserId <= 0 || seen[rule.UserId] || rule.ForcedPrizeId < 0 || len(rule.ExcludedPrizeIds) > lotteryMaxExcludedPrizes {
				return ErrLotteryInvalid
			}
			seen[rule.UserId] = true
			userIds = append(userIds, rule.UserId)
			if rule.ForcedPrizeId > 0 && !prizes[rule.ForcedPrizeId] {
				return ErrLotteryInvalid
			}
			slices.Sort(rule.ExcludedPrizeIds)
			rule.ExcludedPrizeIds = slices.Compact(rule.ExcludedPrizeIds)
			for _, excluded := range rule.ExcludedPrizeIds {
				if !prizes[excluded] || excluded == rule.ForcedPrizeId {
					return ErrLotteryInvalid
				}
			}
		}
		if len(userIds) > 0 {
			var count int64
			if err := tx.Model(&User{}).Where("id IN ?", userIds).Count(&count).Error; err != nil {
				return err
			}
			if count != int64(len(userIds)) {
				return ErrLotteryInvalid
			}
		}
		data, err := common.Marshal(rules)
		if err != nil {
			return err
		}
		return tx.Model(&Lottery{}).Where("id = ?", id).Update("rule_config", string(data)).Error
	})
}

// Apply user-specific outcome rules. A forced prize with a single total copy
// is reserved for its designated winner: every other account draws from — and
// sees — a pool without it, while the winner's own listing keeps the
// configured odds. Exclusion rules stay invisible in listings.
func (lottery *Lottery) applyUserPrizeRules(userId int, forDraw bool) error {
	var rules []LotteryUserRule
	if lottery.RuleConfig != "" {
		if err := common.UnmarshalJsonStr(lottery.RuleConfig, &rules); err != nil {
			return ErrLotteryInvalid
		}
	}
	reserved := map[int]bool{}
	for _, rule := range rules {
		if rule.ForcedPrizeId <= 0 {
			continue
		}
		for _, prize := range lottery.Prizes {
			if prize.Id == rule.ForcedPrizeId && prize.Quantity == 1 {
				reserved[rule.ForcedPrizeId] = true
				break
			}
		}
	}
	var matched *LotteryUserRule
	for i := range rules {
		if rules[i].UserId == userId {
			matched = &rules[i]
			break
		}
	}
	if matched != nil && matched.ForcedPrizeId > 0 {
		if forDraw {
			// The designated winner can only win the forced prize.
			for i := range lottery.Prizes {
				prize := &lottery.Prizes[i]
				prize.Probability = 0
				if prize.Id == matched.ForcedPrizeId && prize.Remaining > 0 {
					prize.Probability = LotteryProbabilityTotal
				}
			}
			lottery.GuaranteedWin = true
		}
		available := false
		for _, prize := range lottery.Prizes {
			if prize.Id == matched.ForcedPrizeId && prize.Remaining > 0 {
				available = true
				break
			}
		}
		lottery.DrawAvailable = &available
		return nil
	}
	for i := range lottery.Prizes {
		prize := &lottery.Prizes[i]
		if reserved[prize.Id] {
			prize.Probability = 0
		}
		if forDraw && matched != nil && slices.Contains(matched.ExcludedPrizeIds, prize.Id) {
			prize.Probability = 0
		}
	}
	return nil
}

func CreateLottery(lottery *Lottery, adminId int) error {
	lottery.Name = strings.TrimSpace(lottery.Name)
	if adminId <= 0 || utf8.RuneCountInString(lottery.Name) == 0 || utf8.RuneCountInString(lottery.Name) > 100 || utf8.RuneCountInString(lottery.Description) > 2000 || lottery.StartsAt <= 0 || lottery.EndsAt <= lottery.StartsAt || lottery.EndsAt <= time.Now().Unix() || len(lottery.Prizes) == 0 || len(lottery.Prizes) > 20 {
		return ErrLotteryInvalid
	}
	if lottery.TicketQuota < 0 || common.ValidateWalletQuota(lottery.TicketQuota) != nil {
		return ErrLotteryInvalid
	}
	if lottery.MinUsedQuota < 0 || lottery.MinUsedQuota > int64(common.MaxWalletQuota) {
		return ErrLotteryInvalid
	}
	if lottery.UsedQuotaWindowSeconds < 0 || lottery.UsedQuotaWindowSeconds > lotteryMaxUsedQuotaWindowSeconds {
		return ErrLotteryInvalid
	}
	if lottery.MinUsedQuota == 0 {
		lottery.UsedQuotaWindowSeconds = 0
	}
	if lottery.MinRecentUsedQuota < 0 || lottery.MinRecentUsedQuota > int64(common.MaxWalletQuota) {
		return ErrLotteryInvalid
	}
	if lottery.RecentUsedQuotaWindowSeconds < 0 || lottery.RecentUsedQuotaWindowSeconds > lotteryMaxUsedQuotaWindowSeconds {
		return ErrLotteryInvalid
	}
	if lottery.MinRecentUsedQuota == 0 {
		lottery.RecentUsedQuotaWindowSeconds = 0
	} else if lottery.RecentUsedQuotaWindowSeconds == 0 {
		return ErrLotteryInvalid
	}
	if lottery.RecentUsedQuotaWindowSeconds == 0 && lottery.UsedQuotaWindowSeconds == 0 {
		lottery.BypassUsageForNewUsers = false
	}
	probability, budget := 0, int64(0)
	for i := range lottery.Prizes {
		prize := &lottery.Prizes[i]
		prize.Name = strings.TrimSpace(prize.Name)
		if utf8.RuneCountInString(prize.Name) == 0 || utf8.RuneCountInString(prize.Name) > 100 || prize.Quota <= 0 || common.ValidateWalletQuota(prize.Quota) != nil || prize.Quantity <= 0 || prize.Quantity > 1000000 || prize.Probability <= 0 || prize.Probability > LotteryProbabilityTotal {
			return ErrLotteryInvalid
		}
		// Check before multiplying so neither the prize budget nor its sum can overflow.
		if int64(prize.Quota) > (int64(common.MaxWalletQuota)-budget)/int64(prize.Quantity) {
			return ErrLotteryInvalid
		}
		budget += int64(prize.Quota) * int64(prize.Quantity)
		probability += prize.Probability
		if !lottery.GuaranteedWin && probability > LotteryProbabilityTotal {
			return ErrLotteryInvalid
		}
		prize.Id, prize.LotteryId, prize.Remaining = 0, 0, prize.Quantity
	}
	lottery.RuleConfig, lottery.UserRules, lottery.DrawAvailable, lottery.UserUsedQuota, lottery.UserRecentUsedQuota, lottery.UsageBypassed = "", nil, nil, nil, nil, nil
	lottery.Id, lottery.CreatedBy, lottery.CreatedAt, lottery.DrawCount, lottery.Result = 0, adminId, time.Now().Unix(), 0, nil
	return DB.Transaction(func(tx *gorm.DB) error {
		return tx.Create(lottery).Error
	})
}

func ListLotteries(userId int, admin bool, start, limit int) ([]Lottery, int64, error) {
	query := DB.Model(&Lottery{})
	if !admin {
		query = query.Where("enabled = ?", true)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	items := make([]Lottery, 0)
	if err := query.Preload("Prizes", func(tx *gorm.DB) *gorm.DB { return tx.Order("id asc") }).Order("id desc").Offset(start).Limit(limit).Find(&items).Error; err != nil {
		return nil, 0, err
	}
	for i := range items {
		if admin {
			if items[i].RuleConfig != "" {
				if err := common.UnmarshalJsonStr(items[i].RuleConfig, &items[i].UserRules); err != nil {
					return nil, 0, ErrLotteryInvalid
				}
			}
		} else if err := items[i].applyUserPrizeRules(userId, false); err != nil {
			return nil, 0, err
		}
	}
	if userId > 0 && len(items) > 0 {
		ids := make([]int, len(items))
		for i := range items {
			ids[i] = items[i].Id
		}
		var draws []LotteryDraw
		if err := DB.Where("user_id = ? AND lottery_id IN ?", userId, ids).Find(&draws).Error; err != nil {
			return nil, 0, err
		}
		results := make(map[int]*LotteryDraw, len(draws))
		for i := range draws {
			results[draws[i].LotteryId] = &draws[i]
		}
		for i := range items {
			items[i].Result = results[items[i].Id]
		}
		if !admin {
			if err := populateLotteryUserUsedQuota(items, userId); err != nil {
				return nil, 0, err
			}
		}
	}
	return items, total, nil
}

func lotteryBypassedByNewAccount(lottery *Lottery, userCreatedAt int64, now int64) bool {
	if !lottery.BypassUsageForNewUsers || userCreatedAt <= 0 {
		return false
	}
	window := lottery.RecentUsedQuotaWindowSeconds
	if window <= 0 {
		window = lottery.UsedQuotaWindowSeconds
	}
	if window <= 0 {
		return false
	}
	return now-userCreatedAt < window
}

func populateLotteryUserUsedQuota(items []Lottery, userId int) error {
	needTotal := false
	needCreatedAt := false
	hasWindow := false
	for i := range items {
		if items[i].MinUsedQuota > 0 {
			if items[i].UsedQuotaWindowSeconds <= 0 {
				needTotal = true
			} else {
				hasWindow = true
			}
		}
		if items[i].MinRecentUsedQuota > 0 && items[i].RecentUsedQuotaWindowSeconds > 0 {
			hasWindow = true
		}
		if items[i].BypassUsageForNewUsers && (items[i].MinUsedQuota > 0 || items[i].MinRecentUsedQuota > 0) {
			needCreatedAt = true
		}
	}
	if !needTotal && !hasWindow && !needCreatedAt {
		return nil
	}
	var user User
	if needTotal || needCreatedAt {
		err := DB.Select("used_quota", "created_at").First(&user, "id = ?", userId).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
	}
	now := time.Now().Unix()
	windowCache := make(map[int64]int64)
	getWindowUsage := func(window int64) (int64, error) {
		if used, ok := windowCache[window]; ok {
			return used, nil
		}
		used, err := getUserLotteryUsedQuota(DB, userId, 0, window, now)
		if err != nil {
			return 0, err
		}
		windowCache[window] = used
		return used, nil
	}
	for i := range items {
		if items[i].MinUsedQuota > 0 {
			window := items[i].UsedQuotaWindowSeconds
			if window <= 0 {
				used := max(int64(user.UsedQuota)+getPendingBatchUsedQuota(userId), 0)
				items[i].UserUsedQuota = &used
			} else {
				used, err := getWindowUsage(window)
				if err != nil {
					return err
				}
				items[i].UserUsedQuota = &used
			}
		}
		if items[i].MinRecentUsedQuota > 0 && items[i].RecentUsedQuotaWindowSeconds > 0 {
			used, err := getWindowUsage(items[i].RecentUsedQuotaWindowSeconds)
			if err != nil {
				return err
			}
			items[i].UserRecentUsedQuota = &used
		}
		if items[i].MinUsedQuota > 0 || items[i].MinRecentUsedQuota > 0 {
			if lotteryBypassedByNewAccount(&items[i], user.CreatedAt, now) {
				bypassed := true
				items[i].UsageBypassed = &bypassed
			}
		}
	}
	return nil
}

func getUserLotteryUsedQuota(tx *gorm.DB, userId int, totalUsedQuota int, windowSeconds int64, now int64) (int64, error) {
	if windowSeconds <= 0 {
		return max(int64(totalUsedQuota)+getPendingBatchUsedQuota(userId), 0), nil
	}
	since := now - windowSeconds
	queryDB := LOG_DB
	if queryDB == nil || queryDB == DB {
		queryDB = tx
	}
	var netUsed int64
	err := queryDB.Model(&Log{}).
		Select("COALESCE(SUM(CASE WHEN type = ? THEN quota WHEN type = ? THEN -quota ELSE 0 END), 0)", LogTypeConsume, LogTypeRefund).
		Where("user_id = ? AND type IN ? AND created_at >= ?", userId, []int{LogTypeConsume, LogTypeRefund}, since).
		Scan(&netUsed).Error
	if err != nil {
		return 0, err
	}
	return max(netUsed, 0), nil
}

func SetLotteryEnabled(id int, enabled bool) error {
	result := DB.Model(&Lottery{}).Where("id = ?", id).Update("enabled", enabled)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		var count int64
		if err := DB.Model(&Lottery{}).Where("id = ?", id).Count(&count).Error; err != nil {
			return err
		}
		if count == 0 {
			return gorm.ErrRecordNotFound
		}
	}
	return nil
}

func ListLotteryDraws(id int, start, limit int) ([]LotteryDraw, int64, error) {
	query := DB.Model(&LotteryDraw{}).Where("lottery_id = ?", id)
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	items := make([]LotteryDraw, 0)
	err := query.Order("id desc").Offset(start).Limit(limit).Find(&items).Error
	return items, total, err
}

func DrawLottery(lotteryId, userId int) (*LotteryDraw, error) {
	if lotteryId <= 0 || userId <= 0 {
		return nil, ErrLotteryUnavailable
	}
	draw := LotteryDraw{}
	reservedQuota := 0
	var cacheErr error
	if common.RedisEnabled {
		_, cacheErr = GetUserCache(userId)
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		// A write locks this activity before reading. This also serializes draws on SQLite,
		// without unsupported FOR UPDATE or a read-to-write transaction upgrade.
		locked := tx.Model(&Lottery{}).Where("id = ?", lotteryId).Update("draw_count", gorm.Expr("draw_count + 1"))
		if locked.Error != nil {
			return locked.Error
		}
		if locked.RowsAffected != 1 {
			return ErrLotteryUnavailable
		}
		var user User
		if err := tx.Select("id", "status", "used_quota", "created_at").First(&user, "id = ?", userId).Error; err != nil {
			return ErrLotteryUnavailable
		}
		if user.Status != common.UserStatusEnabled {
			return ErrLotteryUnavailable
		}
		previous := tx.Where("lottery_id = ? AND user_id = ?", lotteryId, userId).First(&draw).Error
		if previous == nil {
			draw.AlreadyDrawn = true
			return tx.Model(&Lottery{}).Where("id = ?", lotteryId).Update("draw_count", gorm.Expr("draw_count - 1")).Error
		}
		if !errors.Is(previous, gorm.ErrRecordNotFound) {
			return previous
		}
		var lottery Lottery
		if err := tx.Preload("Prizes", func(db *gorm.DB) *gorm.DB { return db.Order("id asc") }).First(&lottery, "id = ?", lotteryId).Error; err != nil {
			return err
		}
		now := time.Now().Unix()
		if !lottery.Enabled {
			return ErrLotteryUnavailable
		}
		if now < lottery.StartsAt {
			return ErrLotteryNotStarted
		}
		if now >= lottery.EndsAt {
			return ErrLotteryEnded
		}
		if lottery.MinUsedQuota < 0 || lottery.MinUsedQuota > int64(common.MaxWalletQuota) || lottery.UsedQuotaWindowSeconds < 0 || lottery.UsedQuotaWindowSeconds > lotteryMaxUsedQuotaWindowSeconds {
			return ErrLotteryInvalid
		}
		if lottery.MinRecentUsedQuota < 0 || lottery.MinRecentUsedQuota > int64(common.MaxWalletQuota) || lottery.RecentUsedQuotaWindowSeconds < 0 || lottery.RecentUsedQuotaWindowSeconds > lotteryMaxUsedQuotaWindowSeconds {
			return ErrLotteryInvalid
		}
		if lottery.MinRecentUsedQuota > 0 && lottery.RecentUsedQuotaWindowSeconds <= 0 {
			return ErrLotteryInvalid
		}
		if !lotteryBypassedByNewAccount(&lottery, user.CreatedAt, now) {
			if lottery.MinUsedQuota > 0 {
				usedQuota, err := getUserLotteryUsedQuota(tx, userId, user.UsedQuota, lottery.UsedQuotaWindowSeconds, now)
				if err != nil {
					return err
				}
				if usedQuota <= lottery.MinUsedQuota {
					return ErrLotteryMinUsedQuota
				}
			}
			if lottery.MinRecentUsedQuota > 0 {
				recentUsedQuota, err := getUserLotteryUsedQuota(tx, userId, 0, lottery.RecentUsedQuotaWindowSeconds, now)
				if err != nil {
					return err
				}
				if recentUsedQuota < lottery.MinRecentUsedQuota {
					return ErrLotteryMinRecentUsedQuota
				}
			}
		}
		if err := lottery.applyUserPrizeRules(userId, true); err != nil {
			return err
		}
		probabilityTotal := LotteryProbabilityTotal
		if lottery.GuaranteedWin {
			probabilityTotal = 0
			for _, prize := range lottery.Prizes {
				if prize.Remaining > 0 && prize.Probability > 0 {
					probabilityTotal += prize.Probability
				}
			}
			if probabilityTotal == 0 {
				return ErrLotterySoldOut
			}
		}
		if lottery.TicketQuota < 0 || common.ValidateWalletQuota(lottery.TicketQuota) != nil {
			return ErrLotteryInvalid
		}
		if lottery.TicketQuota > 0 {
			// Reserve against the live cache too: API deductions may still be queued for the database.
			if common.RedisEnabled {
				if cacheErr != nil {
					return ErrLotteryUnavailable
				}
				cached, cacheErr := cacheTryReserveUserQuota(userId, int64(lottery.TicketQuota))
				if cacheErr != nil || cached == cacheQuotaMiss {
					common.SysError("lottery ticket cache reservation unavailable")
					return ErrLotteryUnavailable
				}
				if cached == cacheQuotaInsufficient {
					return ErrLotteryTicketBalance
				}
				if cached == cacheQuotaOK {
					reservedQuota = lottery.TicketQuota
				}
			}
			charged := tx.Model(&User{}).Where("id = ? AND status = ? AND quota >= ?", userId, common.UserStatusEnabled, lottery.TicketQuota).
				Update("quota", gorm.Expr("quota - ?", lottery.TicketQuota))
			if charged.Error != nil {
				return charged.Error
			}
			if charged.RowsAffected != 1 {
				return ErrLotteryTicketBalance
			}
		}
		roll, err := rand.Int(rand.Reader, big.NewInt(int64(probabilityTotal)))
		if err != nil {
			return err
		}
		draw = LotteryDraw{LotteryId: lotteryId, UserId: userId, QuotaCharged: lottery.TicketQuota, CreatedAt: now}
		threshold := 0
		for _, prize := range lottery.Prizes {
			if lottery.GuaranteedWin && (prize.Remaining <= 0 || prize.Probability <= 0) {
				continue
			}
			if prize.Probability <= 0 {
				// Zero probability never wins, even in normal mode.
				continue
			}
			threshold += prize.Probability
			if int(roll.Int64()) >= threshold {
				continue
			}
			// Sold-out probabilities become no-win, rather than increasing other odds.
			if prize.Remaining > 0 {
				result := tx.Model(&LotteryPrize{}).Where("id = ? AND remaining > 0", prize.Id).Update("remaining", gorm.Expr("remaining - 1"))
				if result.Error != nil {
					return result.Error
				}
				if result.RowsAffected != 1 {
					return ErrLotteryUnavailable
				}
				draw.PrizeId, draw.PrizeName, draw.QuotaAwarded = prize.Id, prize.Name, prize.Quota
				if err := creditTopUpQuota(tx, userId, prize.Quota, nil); err != nil {
					return err
				}
			}
			break
		}
		return tx.Create(&draw).Error
	})
	if err != nil {
		if reservedQuota > 0 {
			if result, refundErr := cacheApplyUserQuotaDelta(userId, int64(reservedQuota)); refundErr != nil || result != cacheQuotaOK {
				common.SysError("failed to restore lottery ticket quota cache after rollback")
			}
		}
		return nil, err
	}
	if !draw.AlreadyDrawn {
		syncCreditUserQuotaCache(userId, draw.QuotaAwarded, "lottery")
	}
	return &draw, nil
}
