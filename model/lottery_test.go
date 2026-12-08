package model

import (
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	mysqlconfig "github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func lotteryFixture(t *testing.T, quantity int) (*Lottery, *User) {
	t.Helper()
	require.NoError(t, DB.AutoMigrate(&Lottery{}, &LotteryPrize{}, &LotteryDraw{}))
	for _, value := range []any{&LotteryDraw{}, &LotteryPrize{}, &Lottery{}} {
		require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(value).Error)
	}
	t.Cleanup(func() {
		for _, value := range []any{&LotteryDraw{}, &LotteryPrize{}, &Lottery{}, &User{}} {
			require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Unscoped().Delete(value).Error)
		}
	})
	user := &User{Username: "lottery-user", Status: common.UserStatusEnabled, Quota: 100}
	require.NoError(t, DB.Create(user).Error)
	lottery := &Lottery{Name: "Balance draw", StartsAt: time.Now().Unix() - 60, EndsAt: time.Now().Unix() + 3600, Enabled: true, Prizes: []LotteryPrize{{Name: "Credit", Quota: 50, Quantity: quantity, Probability: LotteryProbabilityTotal}}}
	require.NoError(t, CreateLottery(lottery, 1))
	return lottery, user
}

func TestLotteryCreditsOnceAndRetriesReturnOriginalResult(t *testing.T) {
	lottery, user := lotteryFixture(t, 2)
	first, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	assert.Equal(t, 50, first.QuotaAwarded)
	second, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	assert.True(t, second.AlreadyDrawn)
	assert.Equal(t, first.Id, second.Id)
	require.NoError(t, DB.First(user, "id = ?", user.Id).Error)
	assert.Equal(t, 150, user.Quota)
	var saved Lottery
	require.NoError(t, DB.Preload("Prizes").First(&saved, lottery.Id).Error)
	assert.Equal(t, 1, saved.DrawCount)
	assert.Equal(t, 1, saved.Prizes[0].Remaining)
}

func TestLotteryTimeAndEnabledGuardsDoNotConsumeAttempt(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	require.NoError(t, DB.Model(lottery).Update("ticket_quota", 30).Error)
	for _, tc := range []struct {
		name   string
		fields map[string]any
		want   error
	}{
		{"future", map[string]any{"starts_at": time.Now().Unix() + 60}, ErrLotteryNotStarted},
		{"ended", map[string]any{"starts_at": time.Now().Unix() - 60, "ends_at": time.Now().Unix()}, ErrLotteryEnded},
		{"disabled", map[string]any{"ends_at": time.Now().Unix() + 60, "enabled": false}, ErrLotteryUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.NoError(t, DB.Model(&Lottery{}).Where("id = ?", lottery.Id).Updates(tc.fields).Error)
			_, err := DrawLottery(lottery.Id, user.Id)
			require.ErrorIs(t, err, tc.want)
			var count int64
			require.NoError(t, DB.Model(&LotteryDraw{}).Count(&count).Error)
			assert.Zero(t, count)
			require.NoError(t, DB.First(user, user.Id).Error)
			assert.Equal(t, 100, user.Quota)
		})
	}
}

func TestLotteryWalletOverflowRollsBackPrizeAndDraw(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	require.NoError(t, DB.Model(user).Update("quota", common.MaxWalletQuota-10).Error)
	_, err := DrawLottery(lottery.Id, user.Id)
	require.ErrorIs(t, err, ErrTopUpQuotaLimitExceeded)
	var prize LotteryPrize
	require.NoError(t, DB.First(&prize, lottery.Prizes[0].Id).Error)
	assert.Equal(t, 1, prize.Remaining)
	var count int64
	require.NoError(t, DB.Model(&LotteryDraw{}).Count(&count).Error)
	assert.Zero(t, count)
}

func TestLotteryConcurrentDrawsNeverOverissueLastPrize(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	other := &User{Username: "lottery-other", AffCode: "lottery-other", Status: common.UserStatusEnabled}
	require.NoError(t, DB.Create(other).Error)
	var group sync.WaitGroup
	results := make(chan *LotteryDraw, 2)
	errorsCh := make(chan error, 2)
	for _, id := range []int{user.Id, other.Id} {
		group.Go(func() { draw, err := DrawLottery(lottery.Id, id); results <- draw; errorsCh <- err })
	}
	group.Wait()
	close(results)
	close(errorsCh)
	for err := range errorsCh {
		require.NoError(t, err)
	}
	won := 0
	for draw := range results {
		if draw.QuotaAwarded > 0 {
			won++
		}
	}
	assert.Equal(t, 1, won)
	var prize LotteryPrize
	require.NoError(t, DB.First(&prize, lottery.Prizes[0].Id).Error)
	assert.Zero(t, prize.Remaining)
}

func TestLotteryDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN is not configured")
				}
				config, err := mysqlconfig.ParseDSN(dsn)
				require.NoError(t, err)
				host, _, err := net.SplitHostPort(config.Addr)
				require.NoError(t, err)
				require.True(t, net.ParseIP(host).IsLoopback(), "only loopback test databases are allowed")
				require.True(t, strings.Contains(config.DBName, "test"), "only explicitly named test databases are allowed")
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN is not configured")
				}
				parsed, err := url.Parse(dsn)
				require.NoError(t, err)
				require.True(t, net.ParseIP(parsed.Hostname()).IsLoopback(), "only loopback test databases are allowed")
				require.True(t, strings.Contains(parsed.Path, "test"), "only explicitly named test databases are allowed")
				driver = postgres.Open(dsn)
			}
			prefix := fmt.Sprintf("lottery_%d_", time.Now().UnixNano())
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: prefix}})
			require.NoError(t, err)
			connection, err := db.DB()
			require.NoError(t, err)
			if dialect == "sqlite" {
				connection.SetMaxOpenConns(1)
			} else {
				connection.SetMaxOpenConns(8)
			}
			previousDB, previousLogDB, previousType := DB, LOG_DB, common.MainDatabaseType()
			DB, LOG_DB = db, db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				require.NoError(t, db.Migrator().DropTable(&LotteryDraw{}, &LotteryPrize{}, &Lottery{}, &Log{}, &User{}))
				DB, LOG_DB = previousDB, previousLogDB
				common.SetMainDatabaseType(previousType)
				initCol()
				require.NoError(t, connection.Close())
			})
			// Upgrade a populated pre-feature user table, then repeat migration to prove idempotency.
			require.NoError(t, db.AutoMigrate(&User{}, &Log{}))
			user := &User{Username: "preserved-user", AffCode: "preserved", Status: common.UserStatusEnabled, Quota: 100}
			require.NoError(t, db.Create(user).Error)
			require.NoError(t, db.AutoMigrate(&Lottery{}, &LotteryPrize{}, &LotteryDraw{}))
			legacy := &Lottery{Name: "existing activity", StartsAt: 1, EndsAt: 2, Enabled: true}
			require.NoError(t, db.Create(legacy).Error)
			// Upgrade the released lottery schema, then migrate twice.
			require.NoError(t, db.Migrator().DropColumn(&Lottery{}, "RuleConfig"))
			require.NoError(t, db.AutoMigrate(&Lottery{}, &LotteryPrize{}, &LotteryDraw{}))
			require.NoError(t, db.AutoMigrate(&Lottery{}, &LotteryPrize{}, &LotteryDraw{}))
			require.NoError(t, db.First(legacy, legacy.Id).Error)
			assert.Zero(t, legacy.TicketQuota)
			assert.Zero(t, legacy.MinUsedQuota)
			assert.Zero(t, legacy.UsedQuotaWindowSeconds)
			assert.Zero(t, legacy.MinRecentUsedQuota)
			assert.Zero(t, legacy.RecentUsedQuotaWindowSeconds)
			assert.False(t, legacy.BypassUsageForNewUsers)
			assert.Empty(t, legacy.RuleConfig)
			assert.False(t, legacy.GuaranteedWin)
			assert.Equal(t, "existing activity", legacy.Name)
			require.NoError(t, db.First(user, user.Id).Error)
			assert.Equal(t, 100, user.Quota)
			var version string
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("database: %s", version)
			t.Run("credits and retries", TestLotteryCreditsOnceAndRetriesReturnOriginalResult)
			t.Run("user prize rules", TestLotteryUserPrizeRules)
			t.Run("validity period", TestLotteryTimeAndEnabledGuardsDoNotConsumeAttempt)
			t.Run("wallet rollback", TestLotteryWalletOverflowRollsBackPrizeAndDraw)
			t.Run("last prize concurrency", TestLotteryConcurrentDrawsNeverOverissueLastPrize)
			t.Run("concurrent retry", TestLotteryConcurrentRetriesCreditOnlyOnce)
			t.Run("user result isolation", TestLotteryListsOnlyOwnResultAndEnabledActivities)
			t.Run("guaranteed win", TestLotteryGuaranteedWinSkipsSoldOutPrizesAndDoesNotConsumeUnavailableAttempt)
			t.Run("guaranteed concurrency", TestLotteryGuaranteedWinConcurrentLastPrize)
			t.Run("ticket charge and retry", TestLotteryTicketChargesOnceEvenWithoutPrize)
			t.Run("ticket balance boundary", TestLotteryTicketBalanceGuardsAndExactBalance)
			t.Run("ticket rollback", TestLotteryTicketRollbackRestoresBalance)
			t.Run("ticket concurrency", TestLotteryConcurrentActivitiesCannotOverspendTickets)
			t.Run("ticket validation", TestLotteryConfigurationRejectsInvalidTimeProbabilityAndBudget)
			t.Run("min used quota total", TestLotteryMinUsedQuotaTotalRequirement)
			t.Run("min used quota window", TestLotteryMinUsedQuotaRecentWindowRequirement)
			t.Run("min recent used quota independent", TestLotteryIndependentRecentAndTotalUsageRequirements)
			t.Run("new user bypass switch", TestLotteryNewUserBypassUsageSwitch)
		})
	}
}

func TestLotteryListsOnlyOwnResultAndEnabledActivities(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	_, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	own, total, err := ListLotteries(user.Id, false, 0, 20)
	require.NoError(t, err)
	assert.EqualValues(t, 1, total)
	require.Len(t, own, 1)
	require.NotNil(t, own[0].Result)
	other, _, err := ListLotteries(user.Id+1, false, 0, 20)
	require.NoError(t, err)
	require.Len(t, other, 1)
	assert.Nil(t, other[0].Result)
	require.NoError(t, SetLotteryEnabled(lottery.Id, false))
	items, total, err := ListLotteries(user.Id, false, 0, 20)
	require.NoError(t, err)
	assert.Zero(t, total)
	assert.Empty(t, items)
	admin, _, err := ListLotteries(0, true, 0, 20)
	require.NoError(t, err)
	require.Len(t, admin, 1)
}

func TestLotteryConcurrentRetriesCreditOnlyOnce(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	var group sync.WaitGroup
	results := make(chan *LotteryDraw, 2)
	errs := make(chan error, 2)
	for range 2 {
		group.Go(func() { result, err := DrawLottery(lottery.Id, user.Id); results <- result; errs <- err })
	}
	group.Wait()
	close(results)
	close(errs)
	for err := range errs {
		require.NoError(t, err)
	}
	ids := make([]int, 0, 2)
	retries := 0
	for result := range results {
		ids = append(ids, result.Id)
		if result.AlreadyDrawn {
			retries++
		}
	}
	assert.Equal(t, ids[0], ids[1])
	assert.Equal(t, 1, retries)
	require.NoError(t, DB.First(user, user.Id).Error)
	assert.Equal(t, 150, user.Quota)
}

func TestLotteryGuaranteedWinSkipsSoldOutPrizesAndDoesNotConsumeUnavailableAttempt(t *testing.T) {
	_, user := lotteryFixture(t, 1)
	lottery := &Lottery{Name: "Guaranteed", StartsAt: time.Now().Unix() - 60, EndsAt: time.Now().Unix() + 3600, Enabled: true, GuaranteedWin: true, Prizes: []LotteryPrize{
		{Name: "Sold out", Quota: 100, Quantity: 1, Probability: 10000},
		{Name: "Available", Quota: 50, Quantity: 1, Probability: 1},
	}}
	require.NoError(t, CreateLottery(lottery, 1))
	require.NoError(t, DB.Model(&LotteryPrize{}).Where("id = ?", lottery.Prizes[0].Id).Update("remaining", 0).Error)
	draw, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	assert.Equal(t, "Available", draw.PrizeName)
	assert.Equal(t, 50, draw.QuotaAwarded)
	retry, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	assert.True(t, retry.AlreadyDrawn)
	assert.Equal(t, draw.Id, retry.Id)
	other := &User{Username: "guaranteed-other", AffCode: "guaranteed-other", Status: common.UserStatusEnabled}
	require.NoError(t, DB.Create(other).Error)
	_, err = DrawLottery(lottery.Id, other.Id)
	require.ErrorIs(t, err, ErrLotterySoldOut)
	require.NoError(t, DB.First(lottery, lottery.Id).Error)
	assert.Equal(t, 1, lottery.DrawCount)
	var count int64
	require.NoError(t, DB.Model(&LotteryDraw{}).Where("lottery_id = ?", lottery.Id).Count(&count).Error)
	assert.EqualValues(t, 1, count)
	require.NoError(t, DB.First(user, user.Id).Error)
	assert.Equal(t, 150, user.Quota)
	// An unavailable request did not use the account's attempt.
	require.NoError(t, DB.Model(&LotteryPrize{}).Where("id = ?", lottery.Prizes[1].Id).Update("remaining", 1).Error)
	_, err = DrawLottery(lottery.Id, other.Id)
	require.NoError(t, err)
}

func TestLotteryGuaranteedWinConcurrentLastPrize(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	require.NoError(t, DB.Model(lottery).Update("guaranteed_win", true).Error)
	other := &User{Username: "guaranteed-concurrent", AffCode: "guaranteed-concurrent", Status: common.UserStatusEnabled}
	require.NoError(t, DB.Create(other).Error)
	var group sync.WaitGroup
	errs := make(chan error, 2)
	for _, id := range []int{user.Id, other.Id} {
		group.Go(func() {
			draw, err := DrawLottery(lottery.Id, id)
			if err == nil {
				assert.Equal(t, 50, draw.QuotaAwarded)
			}
			errs <- err
		})
	}
	group.Wait()
	close(errs)
	won, soldOut := 0, 0
	for err := range errs {
		if err == nil {
			won++
		} else {
			require.ErrorIs(t, err, ErrLotterySoldOut)
			soldOut++
		}
	}
	assert.Equal(t, 1, won)
	assert.Equal(t, 1, soldOut)
	require.NoError(t, DB.First(lottery, lottery.Id).Error)
	assert.Equal(t, 1, lottery.DrawCount)
}

func TestLotteryTicketChargesOnceEvenWithoutPrize(t *testing.T) {
	for _, noPrize := range []bool{false, true} {
		t.Run(fmt.Sprintf("no prize %t", noPrize), func(t *testing.T) {
			lottery, user := lotteryFixture(t, 1)
			require.NoError(t, DB.Model(lottery).Update("ticket_quota", 30).Error)
			if noPrize {
				require.NoError(t, DB.Model(&LotteryPrize{}).Where("id = ?", lottery.Prizes[0].Id).Update("remaining", 0).Error)
			}
			first, err := DrawLottery(lottery.Id, user.Id)
			require.NoError(t, err)
			assert.Equal(t, 30, first.QuotaCharged)
			want := 120
			if noPrize {
				want = 70
				assert.Zero(t, first.QuotaAwarded)
			}
			second, err := DrawLottery(lottery.Id, user.Id)
			require.NoError(t, err)
			assert.True(t, second.AlreadyDrawn)
			assert.Equal(t, first.Id, second.Id)
			assert.Equal(t, first.QuotaCharged, second.QuotaCharged)
			require.NoError(t, DB.First(user, user.Id).Error)
			assert.Equal(t, want, user.Quota)
		})
	}
}

func TestLotteryTicketBalanceGuardsAndExactBalance(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	require.NoError(t, DB.Model(lottery).Update("ticket_quota", 101).Error)
	_, err := DrawLottery(lottery.Id, user.Id)
	require.ErrorIs(t, err, ErrLotteryTicketBalance)
	require.NoError(t, DB.First(lottery, lottery.Id).Error)
	assert.Zero(t, lottery.DrawCount)
	var draws int64
	require.NoError(t, DB.Model(&LotteryDraw{}).Count(&draws).Error)
	assert.Zero(t, draws)
	require.NoError(t, DB.First(user, user.Id).Error)
	assert.Equal(t, 100, user.Quota)
	require.NoError(t, DB.Model(lottery).Update("ticket_quota", 100).Error)
	result, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	assert.Equal(t, 100, result.QuotaCharged)
	require.NoError(t, DB.First(user, user.Id).Error)
	assert.Equal(t, 50, user.Quota)
}

func TestLotteryTicketRollbackRestoresBalance(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	require.NoError(t, DB.Model(lottery).Update("ticket_quota", 5).Error)
	require.NoError(t, DB.Model(user).Update("quota", common.MaxWalletQuota-10).Error)
	_, err := DrawLottery(lottery.Id, user.Id)
	require.ErrorIs(t, err, ErrTopUpQuotaLimitExceeded)
	require.NoError(t, DB.First(user, user.Id).Error)
	assert.Equal(t, common.MaxWalletQuota-10, user.Quota)
	require.NoError(t, DB.First(lottery, lottery.Id).Error)
	assert.Zero(t, lottery.DrawCount)
	var prize LotteryPrize
	require.NoError(t, DB.First(&prize, lottery.Prizes[0].Id).Error)
	assert.Equal(t, 1, prize.Remaining)
	var draws int64
	require.NoError(t, DB.Model(&LotteryDraw{}).Count(&draws).Error)
	assert.Zero(t, draws)
}

func TestLotteryConcurrentActivitiesCannotOverspendTickets(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	require.NoError(t, DB.Model(lottery).Update("ticket_quota", 80).Error)
	other := &Lottery{Name: "Second paid activity", StartsAt: lottery.StartsAt, EndsAt: lottery.EndsAt, Enabled: true, TicketQuota: 80, Prizes: []LotteryPrize{{Name: "Credit", Quota: 50, Quantity: 1, Probability: LotteryProbabilityTotal}}}
	require.NoError(t, CreateLottery(other, 1))
	require.NoError(t, DB.Model(&LotteryPrize{}).Where("lottery_id IN ?", []int{lottery.Id, other.Id}).Update("remaining", 0).Error)
	var group sync.WaitGroup
	errs := make(chan error, 2)
	for _, id := range []int{lottery.Id, other.Id} {
		group.Go(func() { _, err := DrawLottery(id, user.Id); errs <- err })
	}
	group.Wait()
	close(errs)
	paid, insufficient := 0, 0
	for err := range errs {
		if err == nil {
			paid++
		} else {
			require.ErrorIs(t, err, ErrLotteryTicketBalance)
			insufficient++
		}
	}
	assert.Equal(t, 1, paid)
	assert.Equal(t, 1, insufficient)
	require.NoError(t, DB.First(user, user.Id).Error)
	assert.Equal(t, 20, user.Quota)
}

func TestLotteryTicketsRespectPendingCacheBalanceAndRefundOnRollback(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	useUserCacheMiniRedis(t)
	require.NoError(t, DB.Model(lottery).Update("ticket_quota", 30).Error)
	require.NoError(t, DB.Model(user).Update("auth_version", 1).Error)
	require.NoError(t, DB.First(user, user.Id).Error)
	require.NoError(t, invalidateUserCache(user.Id))
	require.NoError(t, populateUserCache(*user))
	require.NoError(t, cacheDecrUserQuota(user.Id, 80))
	_, err := DrawLottery(lottery.Id, user.Id)
	require.ErrorIs(t, err, ErrLotteryTicketBalance)
	cached, err := getUserQuotaCache(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 20, cached)
	require.NoError(t, DB.First(user, user.Id).Error)
	assert.Equal(t, 100, user.Quota)
	// A failed reward rolls back both the database ticket charge and its Redis reservation.
	require.NoError(t, DB.Model(user).Update("quota", common.MaxWalletQuota-10).Error)
	require.NoError(t, DB.First(user, user.Id).Error)
	require.NoError(t, invalidateUserCache(user.Id))
	require.NoError(t, populateUserCache(*user))
	_, err = DrawLottery(lottery.Id, user.Id)
	require.ErrorIs(t, err, ErrTopUpQuotaLimitExceeded)
	cached, err = getUserQuotaCache(user.Id)
	require.NoError(t, err)
	assert.Equal(t, common.MaxWalletQuota-10, cached)
	// A committed draw applies one debit and one reward to the live balance.
	require.NoError(t, DB.Model(user).Update("quota", 100).Error)
	require.NoError(t, DB.First(user, user.Id).Error)
	require.NoError(t, invalidateUserCache(user.Id))
	require.NoError(t, populateUserCache(*user))
	result, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	assert.Equal(t, 30, result.QuotaCharged)
	cached, err = getUserQuotaCache(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 120, cached)
	_, err = DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	cached, err = getUserQuotaCache(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 120, cached)
}

func TestLotteryUserPrizeRules(t *testing.T) {
	t.Run("single quantity forced prize is reserved for its winner", func(t *testing.T) {
		lottery, user := lotteryFixture(t, 2)
		reservedPrize := LotteryPrize{LotteryId: lottery.Id, Name: "Reserved", Quota: 10, Quantity: 1, Remaining: 1}
		require.NoError(t, DB.Create(&reservedPrize).Error)
		require.NoError(t, SetLotteryUserRules(lottery.Id, []LotteryUserRule{{UserId: user.Id, ForcedPrizeId: reservedPrize.Id}}))
		// The winner's own listing keeps the configured odds and hides the rule.
		items, _, err := ListLotteries(user.Id, false, 0, 20)
		require.NoError(t, err)
		require.Len(t, items, 1)
		assert.Empty(t, items[0].UserRules)
		assert.False(t, items[0].GuaranteedWin)
		require.NotNil(t, items[0].DrawAvailable)
		assert.True(t, *items[0].DrawAvailable)
		admin, _, err := ListLotteries(0, true, 0, 20)
		require.NoError(t, err)
		require.Len(t, admin, 1)
		require.Len(t, admin[0].UserRules, 1)
		// Other accounts honestly lose the reserved prize from their pool.
		stranger := &User{Username: "rule-stranger", AffCode: "rule-stranger", Status: common.UserStatusEnabled, Quota: 100}
		require.NoError(t, DB.Create(stranger).Error)
		strangerList, _, err := ListLotteries(stranger.Id, false, 0, 20)
		require.NoError(t, err)
		require.Len(t, strangerList, 1)
		assert.Equal(t, LotteryProbabilityTotal, strangerList[0].Prizes[0].Probability)
		assert.Zero(t, strangerList[0].Prizes[1].Probability)
		assert.Nil(t, strangerList[0].DrawAvailable)
		draw, err := DrawLottery(lottery.Id, stranger.Id)
		require.NoError(t, err)
		assert.Equal(t, lottery.Prizes[0].Id, draw.PrizeId)
		assert.Equal(t, 50, draw.QuotaAwarded)
		var prize LotteryPrize
		require.NoError(t, DB.First(&prize, reservedPrize.Id).Error)
		assert.Equal(t, 1, prize.Remaining)
		// The designated winner claims the reserved prize exactly once.
		won, err := DrawLottery(lottery.Id, user.Id)
		require.NoError(t, err)
		assert.Equal(t, reservedPrize.Id, won.PrizeId)
		assert.Equal(t, 10, won.QuotaAwarded)
		retry, err := DrawLottery(lottery.Id, user.Id)
		require.NoError(t, err)
		assert.True(t, retry.AlreadyDrawn)
		assert.Equal(t, won.Id, retry.Id)
		require.NoError(t, DB.First(&prize, reservedPrize.Id).Error)
		assert.Zero(t, prize.Remaining)
		// The shared prize keeps decrementing for everyone else.
		late := &User{Username: "rule-late", AffCode: "rule-late", Status: common.UserStatusEnabled, Quota: 100}
		require.NoError(t, DB.Create(late).Error)
		lateDraw, err := DrawLottery(lottery.Id, late.Id)
		require.NoError(t, err)
		assert.Equal(t, 50, lateDraw.QuotaAwarded)
		var shared LotteryPrize
		require.NoError(t, DB.First(&shared, lottery.Prizes[0].Id).Error)
		assert.Zero(t, shared.Remaining)
	})
	t.Run("excluded account is charged for a plain no-win", func(t *testing.T) {
		lottery, user := lotteryFixture(t, 2)
		second := LotteryPrize{LotteryId: lottery.Id, Name: "Second", Quota: 10, Quantity: 1, Remaining: 1}
		require.NoError(t, DB.Create(&second).Error)
		require.NoError(t, SetLotteryUserRules(lottery.Id, []LotteryUserRule{{UserId: user.Id, ExcludedPrizeIds: []int{lottery.Prizes[0].Id, second.Id}}}))
		require.NoError(t, DB.Model(lottery).Update("ticket_quota", 30).Error)
		draw, err := DrawLottery(lottery.Id, user.Id)
		require.NoError(t, err)
		assert.Zero(t, draw.PrizeId)
		assert.Zero(t, draw.QuotaAwarded)
		assert.Equal(t, 30, draw.QuotaCharged)
		require.NoError(t, DB.First(user, "id = ?", user.Id).Error)
		assert.Equal(t, 70, user.Quota)
		// Exclusions stay invisible in the excluded account's listing.
		items, _, err := ListLotteries(user.Id, false, 0, 20)
		require.NoError(t, err)
		assert.Equal(t, LotteryProbabilityTotal, items[0].Prizes[0].Probability)
		// Other accounts keep the full configured pool.
		other := &User{Username: "rule-other", AffCode: "rule-other", Status: common.UserStatusEnabled, Quota: 100}
		require.NoError(t, DB.Create(other).Error)
		otherDraw, err := DrawLottery(lottery.Id, other.Id)
		require.NoError(t, err)
		assert.Equal(t, 50, otherDraw.QuotaAwarded)
		var main LotteryPrize
		require.NoError(t, DB.First(&main, lottery.Prizes[0].Id).Error)
		assert.Equal(t, 1, main.Remaining)
		var untouched LotteryPrize
		require.NoError(t, DB.First(&untouched, second.Id).Error)
		assert.Equal(t, 1, untouched.Remaining)
	})
	t.Run("multi quantity forced prize stays shareable", func(t *testing.T) {
		lottery, user := lotteryFixture(t, 2)
		require.NoError(t, SetLotteryUserRules(lottery.Id, []LotteryUserRule{{UserId: user.Id, ForcedPrizeId: lottery.Prizes[0].Id}}))
		won, err := DrawLottery(lottery.Id, user.Id)
		require.NoError(t, err)
		assert.Equal(t, lottery.Prizes[0].Id, won.PrizeId)
		other := &User{Username: "share-other", AffCode: "share-other", Status: common.UserStatusEnabled, Quota: 100}
		require.NoError(t, DB.Create(other).Error)
		otherDraw, err := DrawLottery(lottery.Id, other.Id)
		require.NoError(t, err)
		assert.Equal(t, 50, otherDraw.QuotaAwarded)
		var prize LotteryPrize
		require.NoError(t, DB.First(&prize, lottery.Prizes[0].Id).Error)
		assert.Zero(t, prize.Remaining)
	})
	t.Run("sold out reserved prize stops the draw without charging", func(t *testing.T) {
		lottery, user := lotteryFixture(t, 1)
		require.NoError(t, DB.Model(lottery).Update("ticket_quota", 30).Error)
		require.NoError(t, SetLotteryUserRules(lottery.Id, []LotteryUserRule{{UserId: user.Id, ForcedPrizeId: lottery.Prizes[0].Id}}))
		require.NoError(t, DB.Model(&LotteryPrize{}).Where("id = ?", lottery.Prizes[0].Id).Update("remaining", 0).Error)
		_, err := DrawLottery(lottery.Id, user.Id)
		require.ErrorIs(t, err, ErrLotterySoldOut)
		require.NoError(t, DB.First(user, "id = ?", user.Id).Error)
		assert.Equal(t, 100, user.Quota)
		items, _, err := ListLotteries(user.Id, false, 0, 20)
		require.NoError(t, err)
		require.NotNil(t, items[0].DrawAvailable)
		assert.False(t, *items[0].DrawAvailable)
	})
	t.Run("rule configuration validation", func(t *testing.T) {
		lottery, user := lotteryFixture(t, 1)
		prize := lottery.Prizes[0].Id
		for _, rules := range [][]LotteryUserRule{
			{{UserId: user.Id, ForcedPrizeId: prize, ExcludedPrizeIds: []int{prize}}},
			{{UserId: user.Id, ForcedPrizeId: -1}},
			{{UserId: user.Id, ForcedPrizeId: prize + 10000}},
			{{UserId: user.Id}, {UserId: user.Id}},
			{{UserId: user.Id + 10000}},
		} {
			require.ErrorIs(t, SetLotteryUserRules(lottery.Id, rules), ErrLotteryInvalid)
		}
		require.NoError(t, SetLotteryUserRules(lottery.Id, nil))
	})
}

func TestLotteryConfigurationRejectsInvalidTimeProbabilityAndBudget(t *testing.T) {
	for _, tc := range []struct {
		name   string
		mutate func(*Lottery)
	}{
		{"invalid period", func(l *Lottery) { l.EndsAt = l.StartsAt }},
		{"probability over 100 percent", func(l *Lottery) { l.Prizes[0].Probability = 10001 }},
		{"budget overflow", func(l *Lottery) { l.Prizes[0].Quota = common.MaxWalletQuota; l.Prizes[0].Quantity = 2 }},
		{"negative award", func(l *Lottery) { l.Prizes[0].Quota = -1 }},
		{"negative ticket", func(l *Lottery) { l.TicketQuota = -1 }},
		{"ticket overflow", func(l *Lottery) { l.TicketQuota = common.MaxWalletQuota + 1 }},
		{"negative min used quota", func(l *Lottery) { l.MinUsedQuota = -1 }},
		{"min used quota overflow", func(l *Lottery) { l.MinUsedQuota = common.MaxWalletQuota + 1 }},
		{"negative usage window", func(l *Lottery) { l.MinUsedQuota = 10; l.UsedQuotaWindowSeconds = -1 }},
		{"usage window overflow", func(l *Lottery) { l.MinUsedQuota = 10; l.UsedQuotaWindowSeconds = lotteryMaxUsedQuotaWindowSeconds + 1 }},
		{"negative min recent used quota", func(l *Lottery) { l.MinRecentUsedQuota = -1 }},
		{"min recent used quota overflow", func(l *Lottery) { l.MinRecentUsedQuota = common.MaxWalletQuota + 1 }},
		{"recent used quota missing window", func(l *Lottery) { l.MinRecentUsedQuota = 10; l.RecentUsedQuotaWindowSeconds = 0 }},
		{"negative recent usage window", func(l *Lottery) { l.MinRecentUsedQuota = 10; l.RecentUsedQuotaWindowSeconds = -1 }},
		{"recent usage window overflow", func(l *Lottery) {
			l.MinRecentUsedQuota = 10
			l.RecentUsedQuotaWindowSeconds = lotteryMaxUsedQuotaWindowSeconds + 1
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			l := &Lottery{Name: "test", StartsAt: time.Now().Unix(), EndsAt: time.Now().Unix() + 60, Prizes: []LotteryPrize{{Name: "test", Quota: 50, Quantity: 1, Probability: 10000}}}
			tc.mutate(l)
			assert.True(t, errors.Is(CreateLottery(l, 1), ErrLotteryInvalid))
		})
	}
	l := &Lottery{Name: "zero min clears window", StartsAt: time.Now().Unix(), EndsAt: time.Now().Unix() + 60, MinUsedQuota: 0, UsedQuotaWindowSeconds: 3600, MinRecentUsedQuota: 0, RecentUsedQuotaWindowSeconds: 3600, BypassUsageForNewUsers: true, Prizes: []LotteryPrize{{Name: "test", Quota: 50, Quantity: 1, Probability: 10000}}}
	require.NoError(t, CreateLottery(l, 1))
	assert.Zero(t, l.UsedQuotaWindowSeconds)
	assert.Zero(t, l.RecentUsedQuotaWindowSeconds)
	assert.False(t, l.BypassUsageForNewUsers)
}

func TestLotteryMinUsedQuotaTotalRequirement(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	require.NoError(t, DB.Model(lottery).Updates(map[string]any{"ticket_quota": 30, "min_used_quota": 500}).Error)
	// Equal to the threshold is rejected without charging ticket or consuming prizes.
	require.NoError(t, DB.Model(user).Update("used_quota", 500).Error)
	_, err := DrawLottery(lottery.Id, user.Id)
	require.ErrorIs(t, err, ErrLotteryMinUsedQuota)
	require.NoError(t, DB.First(user, user.Id).Error)
	assert.Equal(t, 100, user.Quota)
	var prize LotteryPrize
	require.NoError(t, DB.First(&prize, lottery.Prizes[0].Id).Error)
	assert.Equal(t, 1, prize.Remaining)

	items, _, err := ListLotteries(user.Id, false, 0, 20)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.NotNil(t, items[0].UserUsedQuota)
	assert.Equal(t, int64(500), *items[0].UserUsedQuota)

	adminItems, _, err := ListLotteries(0, true, 0, 20)
	require.NoError(t, err)
	require.Len(t, adminItems, 1)
	assert.Nil(t, adminItems[0].UserUsedQuota)

	// Strictly exceeding the threshold succeeds.
	require.NoError(t, DB.Model(user).Update("used_quota", 501).Error)
	draw, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	assert.Equal(t, 50, draw.QuotaAwarded)
	assert.Equal(t, 30, draw.QuotaCharged)
	require.NoError(t, DB.First(user, user.Id).Error)
	assert.Equal(t, 120, user.Quota)

	// Idempotent retry remains allowed even if usage is later lowered.
	require.NoError(t, DB.Model(user).Update("used_quota", 0).Error)
	retry, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	assert.True(t, retry.AlreadyDrawn)
	assert.Equal(t, draw.Id, retry.Id)
}

func TestLotteryMinUsedQuotaRecentWindowRequirement(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	require.NoError(t, DB.AutoMigrate(&Log{}))
	require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&Log{}).Error)
	t.Cleanup(func() {
		require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&Log{}).Error)
	})
	require.NoError(t, DB.Model(lottery).Updates(map[string]any{"ticket_quota": 20, "min_used_quota": 500, "used_quota_window_seconds": 3600}).Error)
	// Lifetime used_quota is huge, but recent window usage is below threshold.
	require.NoError(t, DB.Model(user).Update("used_quota", 999999).Error)
	now := time.Now().Unix()
	logs := []Log{
		{UserId: user.Id, Type: LogTypeConsume, Quota: 10000, CreatedAt: now - 7200}, // outside 1h window
		{UserId: user.Id, Type: LogTypeTopup, Quota: 5000, CreatedAt: now - 600},     // not consumption
		{UserId: user.Id + 1, Type: LogTypeConsume, Quota: 5000, CreatedAt: now - 600},
		{UserId: user.Id, Type: LogTypeConsume, Quota: 600, CreatedAt: now - 300},
		{UserId: user.Id, Type: LogTypeRefund, Quota: 150, CreatedAt: now - 100}, // net recent = 450 <= 500
	}
	require.NoError(t, DB.Create(&logs).Error)

	items, _, err := ListLotteries(user.Id, false, 0, 20)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.NotNil(t, items[0].UserUsedQuota)
	assert.Equal(t, int64(450), *items[0].UserUsedQuota)

	_, err = DrawLottery(lottery.Id, user.Id)
	require.ErrorIs(t, err, ErrLotteryMinUsedQuota)
	require.NoError(t, DB.First(user, user.Id).Error)
	assert.Equal(t, 100, user.Quota)

	// Add enough recent consumption to exceed 500 (450 + 51 = 501).
	require.NoError(t, DB.Create(&Log{UserId: user.Id, Type: LogTypeConsume, Quota: 51, CreatedAt: now - 10}).Error)
	draw, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	assert.Equal(t, 50, draw.QuotaAwarded)
	assert.Equal(t, 20, draw.QuotaCharged)
}

func TestLotteryIndependentRecentAndTotalUsageRequirements(t *testing.T) {
	lottery, user := lotteryFixture(t, 1)
	require.NoError(t, DB.AutoMigrate(&Log{}))
	require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&Log{}).Error)
	t.Cleanup(func() {
		require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&Log{}).Error)
	})
	require.NoError(t, DB.Model(lottery).Updates(map[string]any{
		"ticket_quota":                     10,
		"min_used_quota":                   1000,
		"min_recent_used_quota":            300,
		"recent_used_quota_window_seconds": 3600,
	}).Error)
	now := time.Now().Unix()
	require.NoError(t, DB.Model(user).Update("used_quota", 1000).Error)
	require.NoError(t, DB.Create(&Log{UserId: user.Id, Type: LogTypeConsume, Quota: 300, CreatedAt: now - 60}).Error)

	// Total must strictly exceed 1000.
	_, err := DrawLottery(lottery.Id, user.Id)
	require.ErrorIs(t, err, ErrLotteryMinUsedQuota)

	// Total passes (> 1000), but recent is 299 (< 300).
	require.NoError(t, DB.Model(user).Update("used_quota", 1200).Error)
	require.NoError(t, DB.Create(&Log{UserId: user.Id, Type: LogTypeRefund, Quota: 1, CreatedAt: now - 30}).Error)
	_, err = DrawLottery(lottery.Id, user.Id)
	require.ErrorIs(t, err, ErrLotteryMinRecentUsedQuota)

	// Recent reaches 300 (>= 300): succeeds and listing exposes both counts.
	require.NoError(t, DB.Create(&Log{UserId: user.Id, Type: LogTypeConsume, Quota: 1, CreatedAt: now - 10}).Error)
	items, _, err := ListLotteries(user.Id, false, 0, 20)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.NotNil(t, items[0].UserUsedQuota)
	require.NotNil(t, items[0].UserRecentUsedQuota)
	assert.Equal(t, int64(1200), *items[0].UserUsedQuota)
	assert.Equal(t, int64(300), *items[0].UserRecentUsedQuota)

	draw, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	assert.Equal(t, 50, draw.QuotaAwarded)
	assert.Equal(t, 10, draw.QuotaCharged)
}

func TestLotteryNewUserBypassUsageSwitch(t *testing.T) {
	lottery, user := lotteryFixture(t, 2)
	require.NoError(t, DB.AutoMigrate(&Log{}))
	require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&Log{}).Error)
	t.Cleanup(func() {
		require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&Log{}).Error)
	})
	require.NoError(t, DB.Model(lottery).Updates(map[string]any{
		"ticket_quota":                     10,
		"min_used_quota":                   1000,
		"min_recent_used_quota":            300,
		"recent_used_quota_window_seconds": 3600,
		"bypass_usage_for_new_users":       true,
	}).Error)
	now := time.Now().Unix()

	// Account registered less than 3600s ago bypasses usage requirement.
	require.NoError(t, DB.Model(user).Updates(map[string]any{"used_quota": 0, "created_at": now - 1800}).Error)
	items, _, err := ListLotteries(user.Id, false, 0, 20)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.NotNil(t, items[0].UsageBypassed)
	assert.True(t, *items[0].UsageBypassed)

	draw, err := DrawLottery(lottery.Id, user.Id)
	require.NoError(t, err)
	assert.Equal(t, 50, draw.QuotaAwarded)
	assert.Equal(t, 10, draw.QuotaCharged)

	// Account registered >= 3600s ago is not bypassed.
	older := &User{Username: "older-user", AffCode: "older-user", Status: common.UserStatusEnabled, Quota: 100, UsedQuota: 0, CreatedAt: now - 3600}
	require.NoError(t, DB.Create(older).Error)
	olderItems, _, err := ListLotteries(older.Id, false, 0, 20)
	require.NoError(t, err)
	require.Len(t, olderItems, 1)
	assert.Nil(t, olderItems[0].UsageBypassed)
	_, err = DrawLottery(lottery.Id, older.Id)
	require.ErrorIs(t, err, ErrLotteryMinUsedQuota)

	// Account with missing created_at (0) is not bypassed.
	legacyUser := &User{Username: "legacy-zero-ts", AffCode: "legacy-zero-ts", Status: common.UserStatusEnabled, Quota: 100, UsedQuota: 0}
	require.NoError(t, DB.Create(legacyUser).Error)
	require.NoError(t, DB.Model(legacyUser).Update("created_at", 0).Error)
	_, err = DrawLottery(lottery.Id, legacyUser.Id)
	require.ErrorIs(t, err, ErrLotteryMinUsedQuota)

	// With switch disabled, even a brand new user must satisfy usage requirements.
	require.NoError(t, DB.Model(lottery).Update("bypass_usage_for_new_users", false).Error)
	fresh := &User{Username: "fresh-user", AffCode: "fresh-user", Status: common.UserStatusEnabled, Quota: 100, UsedQuota: 0, CreatedAt: now - 60}
	require.NoError(t, DB.Create(fresh).Error)
	_, err = DrawLottery(lottery.Id, fresh.Id)
	require.ErrorIs(t, err, ErrLotteryMinUsedQuota)
}
