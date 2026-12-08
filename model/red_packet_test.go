package model

import (
	"encoding/base64"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func redPacketTestFixture(t *testing.T) {
	t.Helper()
	require.NoError(t, DB.AutoMigrate(&User{}, &RedPacket{}, &RedPacketClaim{}, &Option{}))
	for _, value := range []any{&RedPacketClaim{}, &RedPacket{}, &User{}, &Option{}} {
		require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Unscoped().Delete(value).Error)
	}
	InitOptionMap()

	prevGeneral := *operation_setting.GetGeneralSetting()
	prevRedPacket := operation_setting.GetRedPacketSetting()
	prevQuotaPerUnit := common.QuotaPerUnit

	common.OptionMapRWMutex.Lock()
	gs := operation_setting.GetGeneralSetting()
	gs.QuotaDisplayType = operation_setting.QuotaDisplayTypeCustom
	gs.CustomCurrencySymbol = "🍥"
	gs.CustomCurrencyExchangeRate = 100 // 1 USD = 🍥100, so 🍥600 = $6 = 3,000,000 quota
	common.QuotaPerUnit = 500000
	common.OptionMapRWMutex.Unlock()

	require.NoError(t, UpdateOption("red_packet_setting.enabled", "true"))
	require.NoError(t, UpdateOption("red_packet_setting.min_amount", "600"))
	require.NoError(t, UpdateOption("red_packet_setting.max_amount", "6000"))
	require.NoError(t, UpdateOption("red_packet_setting.daily_limit", "1"))
	require.NoError(t, UpdateOption("red_packet_setting.max_count", "100"))

	t.Cleanup(func() {
		for _, value := range []any{&RedPacketClaim{}, &RedPacket{}, &User{}} {
			_ = DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Unscoped().Delete(value).Error
		}
		common.OptionMapRWMutex.Lock()
		*operation_setting.GetGeneralSetting() = prevGeneral
		common.QuotaPerUnit = prevQuotaPerUnit
		common.OptionMapRWMutex.Unlock()
		_ = UpdateOption("red_packet_setting.enabled", "true")
		_ = UpdateOption("red_packet_setting.min_amount", "600")
		_ = UpdateOption("red_packet_setting.max_amount", "6000")
		_ = UpdateOption("red_packet_setting.daily_limit", "1")
		_ = UpdateOption("red_packet_setting.max_count", "100")
		_ = prevRedPacket
	})
}

func TestUserAvatarValidationAndPartialUpdate(t *testing.T) {
	redPacketTestFixture(t)
	user := &User{
		Username:    "avatar-user",
		DisplayName: "Avatar User",
		Status:      common.UserStatusEnabled,
		Role:        common.RoleCommonUser,
		AffCode:     "avatar-aff",
		Quota:       5000000,
	}
	require.NoError(t, DB.Create(user).Error)

	// Valid HTTPS URL
	saved, err := UpdateUserAvatar(user.Id, "  https://example.com/avatar.png  ")
	require.NoError(t, err)
	assert.Equal(t, "https://example.com/avatar.png", saved)

	// Valid PNG data URL
	pngPayload := "data:image/png;base64," + base64.StdEncoding.EncodeToString([]byte("fakepngbytes"))
	saved, err = UpdateUserAvatar(user.Id, pngPayload)
	require.NoError(t, err)
	assert.Equal(t, pngPayload, saved)

	// Invalid SVG data URL and javascript scheme rejected
	for _, invalid := range []string{
		"javascript:alert(1)",
		"data:image/svg+xml;base64,PHN2Zz4=",
		"ftp://example.com/a.png",
		"not-a-url",
	} {
		_, err := UpdateUserAvatar(user.Id, invalid)
		require.Error(t, err, "expected error for %s", invalid)
	}

	// Clearing avatar succeeds and leaves quota/role intact
	saved, err = UpdateUserAvatar(user.Id, "")
	require.NoError(t, err)
	assert.Empty(t, saved)

	loaded, err := GetSelfUserById(user.Id)
	require.NoError(t, err)
	assert.Empty(t, loaded.Avatar)
	assert.Equal(t, 5000000, loaded.Quota)
	assert.Equal(t, common.RoleCommonUser, loaded.Role)
}

func TestCreateRedPacketEnforcesMinAmountAndSiteWideDailyLimit(t *testing.T) {
	redPacketTestFixture(t)

	// 🍥600 with rate=100, QuotaPerUnit=500000 -> 3,000,000 quota units; 🍥6000 -> 30,000,000 quota units
	minQuota := operation_setting.RedPacketMinQuota()
	maxQuota := operation_setting.RedPacketMaxQuota()
	assert.Equal(t, int64(3000000), minQuota)
	assert.Equal(t, int64(30000000), maxQuota)

	alice := &User{Username: "alice", DisplayName: "Alice", Avatar: "https://example.com/a.png", Status: common.UserStatusEnabled, AffCode: "alice-aff", Quota: 50000000}
	bob := &User{Username: "bob", DisplayName: "Bob", Status: common.UserStatusEnabled, AffCode: "bob-aff", Quota: 50000000}
	require.NoError(t, DB.Create(alice).Error)
	require.NoError(t, DB.Create(bob).Error)

	// Below minimum (🍥599) fails without deducting quota
	_, err := CreateRedPacket(alice.Id, minQuota-1, 5, RedPacketTypeRandom, "hi")
	require.ErrorIs(t, err, ErrRedPacketMinAmount)

	// Above maximum (🍥6001) fails without deducting quota
	_, err = CreateRedPacket(alice.Id, maxQuota+1, 5, RedPacketTypeRandom, "hi")
	require.ErrorIs(t, err, ErrRedPacketMaxAmount)

	// Insufficient balance fails
	poor := &User{Username: "poor", Status: common.UserStatusEnabled, AffCode: "poor-aff", Quota: int(minQuota - 10)}
	require.NoError(t, DB.Create(poor).Error)
	_, err = CreateRedPacket(poor.Id, minQuota, 5, RedPacketTypeRandom, "hi")
	require.ErrorIs(t, err, ErrRedPacketInsufficientBalance)

	// Concurrent creation by alice and bob: site-wide daily limit (1/day) lets exactly one succeed!
	var wg sync.WaitGroup
	var successCount atomic.Int32
	var limitCount atomic.Int32
	for _, sender := range []*User{alice, bob} {
		wg.Add(1)
		go func(u *User) {
			defer wg.Done()
			_, createErr := CreateRedPacket(u.Id, minQuota, 4, RedPacketTypeRandom, "Happy Coding")
			if createErr == nil {
				successCount.Add(1)
			} else if createErr == ErrRedPacketDailyLimitReached {
				limitCount.Add(1)
			} else {
				t.Errorf("unexpected error: %v", createErr)
			}
		}(sender)
	}
	wg.Wait()

	assert.Equal(t, int32(1), successCount.Load())
	assert.Equal(t, int32(1), limitCount.Load())

	status, err := GetRedPacketStatusSummary()
	require.NoError(t, err)
	assert.Equal(t, int64(1), status.TodayIssuedCount)
	assert.Equal(t, 0, status.RemainingToday)
	assert.False(t, status.CanIssueToday)
	assert.Equal(t, 6000.0, status.MaxAmount)
	assert.Equal(t, maxQuota, status.MaxQuota)
}

func TestClaimRedPacketDistributesExactTotalAndIsIdempotent(t *testing.T) {
	redPacketTestFixture(t)
	minQuota := operation_setting.RedPacketMinQuota()

	sender := &User{Username: "sender", DisplayName: "Sender", Avatar: "https://example.com/s.png", Status: common.UserStatusEnabled, AffCode: "sender-aff", Quota: 10000000}
	require.NoError(t, DB.Create(sender).Error)

	packet, err := CreateRedPacket(sender.Id, minQuota, 3, RedPacketTypeRandom, "Grab it!")
	require.NoError(t, err)
	assert.Equal(t, minQuota, packet.TotalQuota)
	assert.Equal(t, 3, packet.RemainingCount)

	var claimers []*User
	for _, name := range []string{"u1", "u2", "u3", "u4"} {
		u := &User{Username: name, DisplayName: name, Avatar: "https://example.com/" + name + ".png", Status: common.UserStatusEnabled, AffCode: name + "-aff", Quota: 0}
		require.NoError(t, DB.Create(u).Error)
		claimers = append(claimers, u)
	}

	var totalAwarded int64
	for i := range 3 {
		claim, claimErr := ClaimRedPacket(packet.Code, claimers[i].Id)
		require.NoError(t, claimErr)
		assert.False(t, claim.AlreadyClaimed)
		assert.Greater(t, claim.QuotaAwarded, int64(0))
		totalAwarded += claim.QuotaAwarded

		// Repeat claim by same user returns original claim without extra credit
		repeat, repeatErr := ClaimRedPacket(packet.Code, claimers[i].Id)
		require.NoError(t, repeatErr)
		assert.True(t, repeat.AlreadyClaimed)
		assert.Equal(t, claim.QuotaAwarded, repeat.QuotaAwarded)
	}
	assert.Equal(t, minQuota, totalAwarded)

	// 4th user sees red packet empty
	_, err = ClaimRedPacket(packet.Code, claimers[3].Id)
	require.ErrorIs(t, err, ErrRedPacketEmpty)

	// Missing code returns ErrRedPacketNotFound
	_, err = ClaimRedPacket("non-existent-code", claimers[0].Id)
	require.ErrorIs(t, err, ErrRedPacketNotFound)

	// Verify detail hydrates sender and claimer avatars
	detail, err := GetRedPacketByCode(packet.Code, claimers[0].Id)
	require.NoError(t, err)
	assert.Equal(t, "https://example.com/s.png", detail.SenderAvatar)
	assert.Len(t, detail.Claims, 3)
	assert.Equal(t, "https://example.com/u1.png", detail.Claims[0].Avatar)
	require.NotNil(t, detail.MyClaim)
}

func TestCancelRedPacketRefundsRemainingAndSupportsSlotRelease(t *testing.T) {
	redPacketTestFixture(t)
	minQuota := operation_setting.RedPacketMinQuota()

	sender := &User{Username: "cancel-sender", DisplayName: "Sender", Status: common.UserStatusEnabled, AffCode: "cancel-sender-aff", Quota: int(minQuota * 3)}
	claimer := &User{Username: "cancel-claimer", DisplayName: "Claimer", Status: common.UserStatusEnabled, AffCode: "cancel-claimer-aff", Quota: 0}
	stranger := &User{Username: "stranger", DisplayName: "Stranger", Status: common.UserStatusEnabled, AffCode: "stranger-aff", Quota: 0}
	admin := &User{Username: "rp-admin", DisplayName: "Admin", Status: common.UserStatusEnabled, Role: common.RoleAdminUser, AffCode: "rp-admin-aff", Quota: 0}
	for _, u := range []*User{sender, claimer, stranger, admin} {
		require.NoError(t, DB.Create(u).Error)
	}

	packet, err := CreateRedPacket(sender.Id, minQuota, 3, RedPacketTypeFixed, "Cancelable")
	require.NoError(t, err)

	// One share claimed before cancellation
	claim, err := ClaimRedPacket(packet.Code, claimer.Id)
	require.NoError(t, err)
	expectedRefund := minQuota - claim.QuotaAwarded

	// Deleting active packet before cancel/refund fails
	err = DeleteRedPacketByAdmin(packet.Id)
	require.ErrorIs(t, err, ErrRedPacketCannotDeleteActive)

	// Stranger cannot cancel someone else's red packet
	_, err = CancelRedPacket(0, packet.Code, stranger.Id, false, false)
	require.ErrorIs(t, err, ErrRedPacketForbidden)

	// Sender cancels and receives unclaimed refund without releasing daily slot
	cancelled, err := CancelRedPacket(0, packet.Code, sender.Id, false, false)
	require.NoError(t, err)
	assert.Equal(t, RedPacketStatusCancelled, cancelled.Status)
	assert.Equal(t, expectedRefund, cancelled.RefundedQuota)
	assert.Equal(t, int64(0), cancelled.RemainingQuota)

	var reloadedSender User
	require.NoError(t, DB.First(&reloadedSender, "id = ?", sender.Id).Error)
	assert.Equal(t, int(minQuota*2+expectedRefund), reloadedSender.Quota)

	// Further claims fail with ErrRedPacketAlreadyCancelled
	_, err = ClaimRedPacket(packet.Code, stranger.Id)
	require.ErrorIs(t, err, ErrRedPacketAlreadyCancelled)

	// Daily slot remains consumed after user self-cancel
	status, err := GetRedPacketStatusSummary()
	require.NoError(t, err)
	assert.False(t, status.CanIssueToday)

	// Admin cancels while releasing today's daily slot -> create a fresh slot scenario by admin deleting or setting up second slot:
	// Delete cancelled packet record removes row and frees daily slot
	require.NoError(t, DeleteRedPacketByAdmin(packet.Id))
	status, err = GetRedPacketStatusSummary()
	require.NoError(t, err)
	assert.True(t, status.CanIssueToday)

	// New red packet can be issued, and admin cancelling with releaseDailySlot = true also frees today's slot immediately
	packet2, err := CreateRedPacket(sender.Id, minQuota, 2, RedPacketTypeRandom, "Round 2")
	require.NoError(t, err)
	cancelled2, err := CancelRedPacket(packet2.Id, "", admin.Id, true, true)
	require.NoError(t, err)
	assert.Equal(t, minQuota, cancelled2.RefundedQuota)
	assert.Equal(t, RedPacketStatusCancelled, cancelled2.Status)

	status, err = GetRedPacketStatusSummary()
	require.NoError(t, err)
	assert.True(t, status.CanIssueToday)
}
