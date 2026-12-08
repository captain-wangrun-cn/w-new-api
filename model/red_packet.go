package model

import (
	"crypto/rand"
	"errors"
	"fmt"
	"math"
	"math/big"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

const (
	RedPacketTypeRandom = "random"
	RedPacketTypeFixed  = "fixed"

	RedPacketStatusActive    = "active"
	RedPacketStatusCompleted = "completed"
	RedPacketStatusCancelled = "cancelled"
)

var (
	ErrRedPacketDisabled            = errors.New("Red packet feature is not enabled")
	ErrRedPacketInvalid             = errors.New("Invalid red packet configuration")
	ErrRedPacketMinAmount           = errors.New("Red packet amount is below the minimum requirement")
	ErrRedPacketMaxAmount           = errors.New("Red packet amount exceeds the maximum limit")
	ErrRedPacketDailyLimitReached   = errors.New("Today's site-wide red packet limit has been reached")
	ErrRedPacketInsufficientBalance = errors.New("Insufficient balance for red packet")
	ErrRedPacketNotFound            = errors.New("Red packet not found")
	ErrRedPacketEmpty               = errors.New("All red packet shares have been claimed")
	ErrRedPacketAlreadyCancelled    = errors.New("Red packet has already been cancelled")
	ErrRedPacketForbidden           = errors.New("Permission denied for this red packet")
	ErrRedPacketCannotDeleteActive  = errors.New("Cancel and refund active red packet before deleting")
	ErrRedPacketUnavailable         = errors.New("Red packet service is temporarily unavailable")
)

type RedPacket struct {
	Id                int              `json:"id" gorm:"primaryKey"`
	Code              string           `json:"code" gorm:"type:varchar(32);uniqueIndex;not null"`
	SenderId          int              `json:"sender_id" gorm:"not null;index"`
	PacketDate        string           `json:"packet_date" gorm:"type:varchar(10);not null;index"`
	DailySlotKey      *string          `json:"-" gorm:"type:varchar(24);uniqueIndex"`
	Type              string           `json:"type" gorm:"type:varchar(16);not null"`
	Status            string           `json:"status" gorm:"type:varchar(16);not null;default:'active';index"`
	Greeting          string           `json:"greeting" gorm:"type:varchar(200)"`
	TotalQuota        int64            `json:"total_quota" gorm:"bigint;not null"`
	RemainingQuota    int64            `json:"remaining_quota" gorm:"bigint;not null"`
	RefundedQuota     int64            `json:"refunded_quota" gorm:"bigint;not null;default:0"`
	TotalCount        int              `json:"total_count" gorm:"not null"`
	RemainingCount    int              `json:"remaining_count" gorm:"not null"`
	ClaimCount        int              `json:"claim_count" gorm:"not null"`
	CancelledBy       int              `json:"cancelled_by" gorm:"not null;default:0"`
	CancelledAt       int64            `json:"cancelled_at" gorm:"bigint;not null;default:0"`
	CreatedAt         int64            `json:"created_at" gorm:"bigint;not null;index"`
	SenderUsername    string           `json:"sender_username" gorm:"-"`
	SenderDisplayName string           `json:"sender_display_name" gorm:"-"`
	SenderAvatar      string           `json:"sender_avatar" gorm:"-"`
	MyClaim           *RedPacketClaim  `json:"my_claim,omitempty" gorm:"-"`
	Claims            []RedPacketClaim `json:"claims,omitempty" gorm:"-"`
}

type RedPacketClaim struct {
	Id             int    `json:"id" gorm:"primaryKey"`
	RedPacketId    int    `json:"red_packet_id" gorm:"not null;uniqueIndex:idx_red_packet_user"`
	UserId         int    `json:"user_id" gorm:"not null;uniqueIndex:idx_red_packet_user;index"`
	QuotaAwarded   int64  `json:"quota_awarded" gorm:"bigint;not null"`
	CreatedAt      int64  `json:"created_at" gorm:"bigint;not null"`
	Username       string `json:"username" gorm:"-"`
	DisplayName    string `json:"display_name" gorm:"-"`
	Avatar         string `json:"avatar" gorm:"-"`
	AlreadyClaimed bool   `json:"already_claimed,omitempty" gorm:"-"`
}

type RedPacketStatusSummary struct {
	Enabled          bool    `json:"enabled"`
	MinAmount        float64 `json:"min_amount"`
	MinQuota         int64   `json:"min_quota"`
	MaxAmount        float64 `json:"max_amount"`
	MaxQuota         int64   `json:"max_quota"`
	DailyLimit       int     `json:"daily_limit"`
	MaxCount         int     `json:"max_count"`
	TodayIssuedCount int64   `json:"today_issued_count"`
	RemainingToday   int     `json:"remaining_today"`
	CanIssueToday    bool    `json:"can_issue_today"`
	TodayDate        string  `json:"today_date"`
}

func isUniqueConstraintError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, gorm.ErrDuplicatedKey) {
		return true
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "unique") ||
		strings.Contains(msg, "duplicate") ||
		strings.Contains(msg, "23505") ||
		strings.Contains(msg, "1062")
}

type RedPacketSubscriptionSummary struct {
	Subscribed bool   `json:"subscribed"`
	HasEmail   bool   `json:"has_email"`
	Email      string `json:"email"`
}

func normalizeRedPacketStatus(packet *RedPacket) string {
	if packet == nil {
		return RedPacketStatusActive
	}
	status := strings.TrimSpace(packet.Status)
	switch status {
	case RedPacketStatusCancelled, RedPacketStatusCompleted:
		packet.Status = status
	case RedPacketStatusActive:
		if packet.RemainingCount <= 0 {
			packet.Status = RedPacketStatusCompleted
		} else {
			packet.Status = RedPacketStatusActive
		}
	default:
		if packet.RemainingCount <= 0 {
			packet.Status = RedPacketStatusCompleted
		} else {
			packet.Status = RedPacketStatusActive
		}
	}
	return packet.Status
}

func resolveUserNotificationEmail(user *User) string {
	if user == nil {
		return ""
	}
	if email := strings.TrimSpace(user.Email); email != "" {
		return email
	}
	return strings.TrimSpace(user.GetSetting().NotificationEmail)
}

func GetUserRedPacketSubscription(userId int) (*RedPacketSubscriptionSummary, error) {
	if userId <= 0 {
		return &RedPacketSubscriptionSummary{}, nil
	}
	var user User
	if err := DB.Select("id", "email", "setting", "red_packet_email_subscribed").First(&user, "id = ?", userId).Error; err != nil {
		return nil, err
	}
	email := resolveUserNotificationEmail(&user)
	return &RedPacketSubscriptionSummary{
		Subscribed: user.RedPacketEmailSubscribed,
		HasEmail:   email != "",
		Email:      email,
	}, nil
}

func GetRedPacketSubscribers() ([]User, error) {
	var users []User
	err := DB.Select("id", "username", "display_name", "email", "setting", "red_packet_email_subscribed").
		Where("status = ? AND red_packet_email_subscribed = ?", common.UserStatusEnabled, true).
		Find(&users).Error
	return users, err
}

func GetRedPacketStatusSummary() (*RedPacketStatusSummary, error) {
	s := operation_setting.GetRedPacketSetting()
	today := time.Now().Format("2006-01-02")
	var todayCount int64
	if err := DB.Model(&RedPacket{}).
		Where("packet_date = ? AND daily_slot_key IS NOT NULL AND daily_slot_key <> ?", today, "").
		Count(&todayCount).Error; err != nil {
		return nil, err
	}
	remaining := max(s.DailyLimit-int(todayCount), 0)
	return &RedPacketStatusSummary{
		Enabled:          s.Enabled,
		MinAmount:        s.MinAmount,
		MinQuota:         operation_setting.RedPacketMinQuota(),
		MaxAmount:        s.MaxAmount,
		MaxQuota:         operation_setting.RedPacketMaxQuota(),
		DailyLimit:       s.DailyLimit,
		MaxCount:         s.MaxCount,
		TodayIssuedCount: todayCount,
		RemainingToday:   remaining,
		CanIssueToday:    s.Enabled && remaining > 0,
		TodayDate:        today,
	}, nil
}

func hydrateRedPacketUsers(packets []RedPacket, userId int) error {
	if len(packets) == 0 {
		return nil
	}
	userIDSet := make(map[int]struct{}, len(packets))
	packetIDs := make([]int, len(packets))
	for i := range packets {
		packetIDs[i] = packets[i].Id
		if packets[i].SenderId > 0 {
			userIDSet[packets[i].SenderId] = struct{}{}
		}
	}
	if len(userIDSet) > 0 {
		userIDs := make([]int, 0, len(userIDSet))
		for id := range userIDSet {
			userIDs = append(userIDs, id)
		}
		var users []User
		if err := DB.Unscoped().Select("id", "username", "display_name", "avatar").Where("id IN ?", userIDs).Find(&users).Error; err != nil {
			return err
		}
		userMap := make(map[int]User, len(users))
		for _, u := range users {
			userMap[u.Id] = u
		}
		for i := range packets {
			normalizeRedPacketStatus(&packets[i])
			if u, ok := userMap[packets[i].SenderId]; ok {
				packets[i].SenderUsername = u.Username
				packets[i].SenderDisplayName = u.DisplayName
				packets[i].SenderAvatar = u.Avatar
			}
		}
	} else {
		for i := range packets {
			normalizeRedPacketStatus(&packets[i])
		}
	}
	if userId > 0 {
		var myClaims []RedPacketClaim
		if err := DB.Where("user_id = ? AND red_packet_id IN ?", userId, packetIDs).Find(&myClaims).Error; err != nil {
			return err
		}
		claimMap := make(map[int]*RedPacketClaim, len(myClaims))
		for i := range myClaims {
			claimMap[myClaims[i].RedPacketId] = &myClaims[i]
		}
		for i := range packets {
			packets[i].MyClaim = claimMap[packets[i].Id]
		}
	}
	return nil
}

func ListRedPackets(userId int, start, limit int) ([]RedPacket, int64, error) {
	var total int64
	if err := DB.Model(&RedPacket{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	items := make([]RedPacket, 0)
	if err := DB.Order("id desc").Offset(start).Limit(limit).Find(&items).Error; err != nil {
		return nil, 0, err
	}
	if err := hydrateRedPacketUsers(items, userId); err != nil {
		return nil, 0, err
	}
	return items, total, nil
}

func AdminListRedPackets(status string, keyword string, start, limit int) ([]RedPacket, int64, error) {
	query := DB.Model(&RedPacket{})
	switch strings.TrimSpace(strings.ToLower(status)) {
	case RedPacketStatusActive:
		query = query.Where("(status = ? OR status = '') AND remaining_count > 0", RedPacketStatusActive)
	case RedPacketStatusCompleted:
		query = query.Where("status = ? OR ((status = '' OR status = ?) AND remaining_count <= 0)", RedPacketStatusCompleted, RedPacketStatusActive)
	case RedPacketStatusCancelled:
		query = query.Where("status = ?", RedPacketStatusCancelled)
	}
	keyword = strings.TrimSpace(keyword)
	if keyword != "" {
		likePattern := "%" + keyword + "%"
		var matchedUserIDs []int
		if err := DB.Unscoped().Model(&User{}).
			Where("username LIKE ? OR display_name LIKE ?", likePattern, likePattern).
			Pluck("id", &matchedUserIDs).Error; err != nil {
			return nil, 0, err
		}
		if len(matchedUserIDs) > 0 {
			query = query.Where("code LIKE ? OR greeting LIKE ? OR sender_id IN ?", likePattern, likePattern, matchedUserIDs)
		} else {
			query = query.Where("code LIKE ? OR greeting LIKE ?", likePattern, likePattern)
		}
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	items := make([]RedPacket, 0)
	if err := query.Order("id desc").Offset(start).Limit(limit).Find(&items).Error; err != nil {
		return nil, 0, err
	}
	if err := hydrateRedPacketUsers(items, 0); err != nil {
		return nil, 0, err
	}
	return items, total, nil
}

func GetRedPacketByCode(code string, viewerUserId int) (*RedPacket, error) {
	code = strings.TrimSpace(code)
	if code == "" {
		return nil, ErrRedPacketNotFound
	}
	var packet RedPacket
	if err := DB.Where("code = ?", code).First(&packet).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrRedPacketNotFound
		}
		return nil, err
	}
	packets := []RedPacket{packet}
	if err := hydrateRedPacketUsers(packets, viewerUserId); err != nil {
		return nil, err
	}
	packet = packets[0]

	var claims []RedPacketClaim
	if err := DB.Where("red_packet_id = ?", packet.Id).Order("id asc").Find(&claims).Error; err != nil {
		return nil, err
	}
	if len(claims) > 0 {
		claimerIDSet := make(map[int]struct{}, len(claims))
		for _, cl := range claims {
			claimerIDSet[cl.UserId] = struct{}{}
		}
		claimerIDs := make([]int, 0, len(claimerIDSet))
		for id := range claimerIDSet {
			claimerIDs = append(claimerIDs, id)
		}
		var users []User
		if err := DB.Unscoped().Select("id", "username", "display_name", "avatar").Where("id IN ?", claimerIDs).Find(&users).Error; err != nil {
			return nil, err
		}
		userMap := make(map[int]User, len(users))
		for _, u := range users {
			userMap[u.Id] = u
		}
		for i := range claims {
			if u, ok := userMap[claims[i].UserId]; ok {
				claims[i].Username = u.Username
				claims[i].DisplayName = u.DisplayName
				claims[i].Avatar = u.Avatar
			}
		}
	}
	packet.Claims = claims
	return &packet, nil
}

func CreateRedPacket(senderId int, totalQuota int64, totalCount int, packetType string, greeting string) (*RedPacket, error) {
	s := operation_setting.GetRedPacketSetting()
	if !s.Enabled {
		return nil, ErrRedPacketDisabled
	}
	if senderId <= 0 {
		return nil, ErrRedPacketInvalid
	}
	packetType = strings.TrimSpace(packetType)
	if packetType == "" {
		packetType = RedPacketTypeRandom
	}
	if packetType != RedPacketTypeRandom && packetType != RedPacketTypeFixed {
		return nil, ErrRedPacketInvalid
	}
	greeting = strings.TrimSpace(greeting)
	if utf8.RuneCountInString(greeting) > 100 {
		return nil, ErrRedPacketInvalid
	}
	if totalCount <= 0 || totalCount > s.MaxCount {
		return nil, ErrRedPacketInvalid
	}
	minQuota := operation_setting.RedPacketMinQuota()
	if totalQuota < minQuota {
		return nil, ErrRedPacketMinAmount
	}
	maxQuota := operation_setting.RedPacketMaxQuota()
	if maxQuota > 0 && maxQuota >= minQuota && totalQuota > maxQuota {
		return nil, ErrRedPacketMaxAmount
	}
	if totalQuota < int64(totalCount) || totalQuota > int64(common.MaxWalletQuota) {
		return nil, ErrRedPacketInvalid
	}

	var reservedQuota int64
	if common.RedisEnabled {
		if _, cacheErr := GetUserCache(senderId); cacheErr != nil {
			return nil, ErrRedPacketUnavailable
		}
		cached, cacheErr := cacheTryReserveUserQuota(senderId, totalQuota)
		if cacheErr != nil || cached == cacheQuotaMiss {
			common.SysError("red packet quota cache reservation unavailable")
			return nil, ErrRedPacketUnavailable
		}
		if cached == cacheQuotaInsufficient {
			return nil, ErrRedPacketInsufficientBalance
		}
		if cached == cacheQuotaOK {
			reservedQuota = totalQuota
		}
	}

	now := time.Now().Unix()
	today := time.Now().Format("2006-01-02")
	var packet RedPacket
	var sender User

	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Select("id", "username", "display_name", "avatar", "status", "quota").First(&sender, "id = ?", senderId).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrRedPacketUnavailable
			}
			return err
		}
		if sender.Status != common.UserStatusEnabled {
			return ErrRedPacketUnavailable
		}

		var existingSlots []string
		if err := tx.Model(&RedPacket{}).
			Where("packet_date = ? AND daily_slot_key IS NOT NULL AND daily_slot_key <> ?", today, "").
			Pluck("daily_slot_key", &existingSlots).Error; err != nil {
			return err
		}
		if len(existingSlots) >= s.DailyLimit {
			return ErrRedPacketDailyLimitReached
		}
		slotSet := make(map[string]struct{}, len(existingSlots))
		for _, key := range existingSlots {
			slotSet[key] = struct{}{}
		}
		var slotKey string
		for idx := 1; idx <= s.DailyLimit; idx++ {
			candidate := fmt.Sprintf("%s:%d", today, idx)
			if _, exists := slotSet[candidate]; !exists {
				slotKey = candidate
				break
			}
		}
		if slotKey == "" {
			return ErrRedPacketDailyLimitReached
		}

		charged := tx.Model(&User{}).
			Where("id = ? AND status = ? AND quota >= ?", senderId, common.UserStatusEnabled, totalQuota).
			Update("quota", gorm.Expr("quota - ?", totalQuota))
		if charged.Error != nil {
			return charged.Error
		}
		if charged.RowsAffected != 1 {
			return ErrRedPacketInsufficientBalance
		}

		slotKeyCopy := slotKey
		packet = RedPacket{
			Code:              common.GetUUID(),
			SenderId:          senderId,
			PacketDate:        today,
			DailySlotKey:      &slotKeyCopy,
			Type:              packetType,
			Status:            RedPacketStatusActive,
			Greeting:          greeting,
			TotalQuota:        totalQuota,
			RemainingQuota:    totalQuota,
			TotalCount:        totalCount,
			RemainingCount:    totalCount,
			ClaimCount:        0,
			CreatedAt:         now,
			SenderUsername:    sender.Username,
			SenderDisplayName: sender.DisplayName,
			SenderAvatar:      sender.Avatar,
		}
		if err := tx.Create(&packet).Error; err != nil {
			if isUniqueConstraintError(err) {
				return ErrRedPacketDailyLimitReached
			}
			return err
		}
		return nil
	})
	if err != nil {
		if reservedQuota > 0 {
			if result, refundErr := cacheApplyUserQuotaDelta(senderId, reservedQuota); refundErr != nil || result != cacheQuotaOK {
				common.SysError("failed to restore red packet quota cache after rollback")
			}
		}
		return nil, err
	}
	return &packet, nil
}

func computeRedPacketShare(packet *RedPacket) (int64, error) {
	if packet.RemainingCount <= 0 || packet.RemainingQuota <= 0 {
		return 0, ErrRedPacketEmpty
	}
	if packet.RemainingCount == 1 {
		return packet.RemainingQuota, nil
	}
	if packet.Type == RedPacketTypeFixed {
		base := packet.RemainingQuota / int64(packet.RemainingCount)
		rem := packet.RemainingQuota % int64(packet.RemainingCount)
		if rem > 0 {
			return base + 1, nil
		}
		return base, nil
	}
	// Double-mean random split ensuring every remaining share receives at least 1 unit.
	maxSafe := packet.RemainingQuota - int64(packet.RemainingCount-1)
	if maxSafe <= 1 {
		return 1, nil
	}
	doubleMean := (packet.RemainingQuota / int64(packet.RemainingCount)) * 2
	upper := min(maxSafe, max(doubleMean, 1))
	if upper <= 1 {
		return 1, nil
	}
	roll, err := rand.Int(rand.Reader, big.NewInt(upper))
	if err != nil {
		return 0, err
	}
	return roll.Int64() + 1, nil
}

func ClaimRedPacket(code string, userId int) (*RedPacketClaim, error) {
	code = strings.TrimSpace(code)
	if code == "" || userId <= 0 {
		return nil, ErrRedPacketNotFound
	}
	s := operation_setting.GetRedPacketSetting()
	if !s.Enabled {
		return nil, ErrRedPacketDisabled
	}

	var claim RedPacketClaim
	err := DB.Transaction(func(tx *gorm.DB) error {
		if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
			// Acquire SQLite's write lock before reading so concurrent claims serialize
			// without failing on read-to-write transaction upgrades.
			if touchErr := tx.Model(&RedPacket{}).Where("code = ?", code).Update("claim_count", gorm.Expr("claim_count + 0")).Error; touchErr != nil {
				return touchErr
			}
		}

		var packet RedPacket
		if err := lockForUpdate(tx).Where("code = ?", code).First(&packet).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrRedPacketNotFound
			}
			return err
		}

		var user User
		if err := tx.Select("id", "username", "display_name", "avatar", "status").First(&user, "id = ?", userId).Error; err != nil {
			return ErrRedPacketUnavailable
		}
		if user.Status != common.UserStatusEnabled {
			return ErrRedPacketUnavailable
		}

		var existing RedPacketClaim
		prevErr := tx.Where("red_packet_id = ? AND user_id = ?", packet.Id, userId).First(&existing).Error
		if prevErr == nil {
			existing.Username = user.Username
			existing.DisplayName = user.DisplayName
			existing.Avatar = user.Avatar
			existing.AlreadyClaimed = true
			claim = existing
			return nil
		}
		if !errors.Is(prevErr, gorm.ErrRecordNotFound) {
			return prevErr
		}

		if normalizeRedPacketStatus(&packet) == RedPacketStatusCancelled {
			return ErrRedPacketAlreadyCancelled
		}
		if packet.RemainingCount <= 0 || packet.RemainingQuota <= 0 {
			return ErrRedPacketEmpty
		}

		award, err := computeRedPacketShare(&packet)
		if err != nil {
			return err
		}

		nextStatus := RedPacketStatusActive
		if packet.RemainingCount-1 <= 0 {
			nextStatus = RedPacketStatusCompleted
		}

		updated := tx.Model(&RedPacket{}).
			Where("id = ? AND remaining_count = ? AND remaining_quota = ? AND remaining_count > 0 AND remaining_quota >= ?", packet.Id, packet.RemainingCount, packet.RemainingQuota, award).
			Updates(map[string]any{
				"status":          nextStatus,
				"remaining_count": gorm.Expr("remaining_count - 1"),
				"remaining_quota": gorm.Expr("remaining_quota - ?", award),
				"claim_count":     gorm.Expr("claim_count + 1"),
			})
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected != 1 {
			return ErrRedPacketUnavailable
		}

		claim = RedPacketClaim{
			RedPacketId:  packet.Id,
			UserId:       userId,
			QuotaAwarded: award,
			CreatedAt:    time.Now().Unix(),
			Username:     user.Username,
			DisplayName:  user.DisplayName,
			Avatar:       user.Avatar,
		}
		if err := tx.Create(&claim).Error; err != nil {
			return err
		}
		if err := creditTopUpQuota(tx, userId, int(award), nil); err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if !claim.AlreadyClaimed && claim.QuotaAwarded > 0 {
		syncCreditUserQuotaCache(userId, int(claim.QuotaAwarded), "red_packet")
	}
	return &claim, nil
}

// CancelRedPacket cancels an active red packet and refunds its unclaimed balance to the sender.
func CancelRedPacket(id int, code string, operatorUserId int, isAdmin bool, releaseDailySlot bool) (*RedPacket, error) {
	code = strings.TrimSpace(code)
	if (id <= 0 && code == "") || operatorUserId <= 0 {
		return nil, ErrRedPacketNotFound
	}

	var packet RedPacket
	var refundedQuota int64
	err := DB.Transaction(func(tx *gorm.DB) error {
		query := lockForUpdate(tx)
		if id > 0 {
			query = query.Where("id = ?", id)
		} else {
			query = query.Where("code = ?", code)
		}
		if err := query.First(&packet).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrRedPacketNotFound
			}
			return err
		}
		if !isAdmin && packet.SenderId != operatorUserId {
			return ErrRedPacketForbidden
		}
		status := normalizeRedPacketStatus(&packet)
		if status == RedPacketStatusCancelled {
			return ErrRedPacketAlreadyCancelled
		}
		if packet.RemainingCount <= 0 || packet.RemainingQuota <= 0 {
			return ErrRedPacketEmpty
		}
		if packet.RemainingQuota > math.MaxInt {
			return ErrRedPacketInvalid
		}
		refundedQuota = packet.RemainingQuota

		now := time.Now().Unix()
		updates := map[string]any{
			"status":          RedPacketStatusCancelled,
			"remaining_quota": 0,
			"remaining_count": 0,
			"refunded_quota":  refundedQuota,
			"cancelled_by":    operatorUserId,
			"cancelled_at":    now,
		}
		if isAdmin && releaseDailySlot {
			updates["daily_slot_key"] = nil
		}

		updated := tx.Model(&RedPacket{}).
			Where("id = ? AND remaining_quota = ? AND remaining_count = ?", packet.Id, packet.RemainingQuota, packet.RemainingCount).
			Updates(updates)
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected != 1 {
			return ErrRedPacketUnavailable
		}

		if err := creditTopUpQuota(tx, packet.SenderId, int(refundedQuota), nil); err != nil {
			return err
		}

		packet.Status = RedPacketStatusCancelled
		packet.RemainingQuota = 0
		packet.RemainingCount = 0
		packet.RefundedQuota = refundedQuota
		packet.CancelledBy = operatorUserId
		packet.CancelledAt = now
		return nil
	})
	if err != nil {
		return nil, err
	}

	if refundedQuota > 0 {
		syncCreditUserQuotaCache(packet.SenderId, int(refundedQuota), "red_packet_refund")
	}

	packets := []RedPacket{packet}
	if err := hydrateRedPacketUsers(packets, operatorUserId); err != nil {
		return &packet, nil
	}
	return &packets[0], nil
}

// DeleteRedPacketByAdmin removes a finished or cancelled red packet and its claim records.
func DeleteRedPacketByAdmin(id int) error {
	if id <= 0 {
		return ErrRedPacketNotFound
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var packet RedPacket
		if err := lockForUpdate(tx).First(&packet, "id = ?", id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrRedPacketNotFound
			}
			return err
		}
		if normalizeRedPacketStatus(&packet) == RedPacketStatusActive && packet.RemainingCount > 0 && packet.RemainingQuota > 0 {
			return ErrRedPacketCannotDeleteActive
		}
		if err := tx.Where("red_packet_id = ?", packet.Id).Delete(&RedPacketClaim{}).Error; err != nil {
			return err
		}
		return tx.Delete(&RedPacket{}, "id = ?", packet.Id).Error
	})
}
