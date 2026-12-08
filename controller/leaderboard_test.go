package controller

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type userLeaderboardAPIResponse struct {
	Success bool                             `json:"success"`
	Message string                           `json:"message"`
	Data    *service.UserLeaderboardResponse `json:"data"`
}

func setupLeaderboardControllerTestDB(t *testing.T) {
	t.Helper()
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.QuotaData{}, &model.AuditLog{}))
	service.InvalidateUserLeaderboardCache()
	t.Cleanup(service.InvalidateUserLeaderboardCache)

	users := []model.User{
		{Id: 1, Username: "alice", DisplayName: "Alice Pro", Avatar: "https://example.com/alice.png", AffCode: "aff1", Status: common.UserStatusEnabled, Group: "default"},
		{Id: 2, Username: "bob", DisplayName: "Bobby", Avatar: "https://example.com/bob.png", AffCode: "aff2", Setting: `{"leaderboard_visibility":"anonymous"}`, Status: common.UserStatusEnabled, Group: "default"},
		{Id: 3, Username: "carol", DisplayName: "Carol Hidden", Avatar: "https://example.com/carol.png", AffCode: "aff3", Setting: `{"leaderboard_visibility":"hidden"}`, Status: common.UserStatusEnabled, Group: "default"},
		{Id: 4, Username: "dave", DisplayName: "", AffCode: "aff4", Status: common.UserStatusEnabled, Group: "default"},
		{Id: 5, Username: "eve", DisplayName: "Eve Disabled", AffCode: "aff5", Status: common.UserStatusDisabled, Group: "default"},
	}
	for i := range users {
		require.NoError(t, db.Create(&users[i]).Error)
	}

	now := time.Now().Unix()
	hourAligned := now - (now % 3600)
	prevWeek := hourAligned - 9*24*3600

	records := []model.QuotaData{
		// Current week
		{UserID: 1, Username: "alice", ModelName: "claude-sonnet-4", CreatedAt: hourAligned - 3600, Count: 10, Quota: 500, TokenUsed: 200_000},
		{UserID: 1, Username: "alice", ModelName: "gpt-4o", CreatedAt: hourAligned - 7200, Count: 5, Quota: 100, TokenUsed: 50_000},
		{UserID: 2, Username: "bob", ModelName: "gpt-4o", CreatedAt: hourAligned - 3600, Count: 8, Quota: 300, TokenUsed: 150_000},
		{UserID: 3, Username: "carol", ModelName: "claude-opus-4", CreatedAt: hourAligned - 3600, Count: 20, Quota: 999, TokenUsed: 500_000},
		{UserID: 4, Username: "dave", ModelName: "gemini-2.5-pro", CreatedAt: hourAligned - 3600, Count: 3, Quota: 50, TokenUsed: 50_000},
		{UserID: 5, Username: "eve", ModelName: "gpt-4o", CreatedAt: hourAligned - 3600, Count: 99, Quota: 999, TokenUsed: 900_000},
		// Previous week: bob ranked #1, alice ranked #2
		{UserID: 2, Username: "bob", ModelName: "gpt-4o", CreatedAt: prevWeek, Count: 4, Quota: 200, TokenUsed: 100_000},
		{UserID: 1, Username: "alice", ModelName: "claude-sonnet-4", CreatedAt: prevWeek, Count: 2, Quota: 100, TokenUsed: 50_000},
	}
	require.NoError(t, db.Create(&records).Error)
}

func fetchLeaderboard(t *testing.T, query string, userID int) userLeaderboardAPIResponse {
	t.Helper()
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Set("id", userID)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/leaderboard"+query, nil)
	GetUserLeaderboard(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)

	var payload userLeaderboardAPIResponse
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	return payload
}

func TestGetUserLeaderboardPublicRankingIgnoresLegacyVisibility(t *testing.T) {
	setupLeaderboardControllerTestDB(t)
	payload := fetchLeaderboard(t, "?period=week", 4)
	require.True(t, payload.Success, payload.Message)
	require.NotNil(t, payload.Data)
	require.Len(t, payload.Data.Entries, 4)
	assert.Equal(t, 4, payload.Data.TotalParticipants)
	assert.Equal(t, int64(950_000), payload.Data.TotalTokens)
	assert.Equal(t, []string{"#1 Carol Hidden", "#2 Alice Pro", "#3 Bobby", "#4 dave"}, payload.Data.Trend.Users)
	for _, entry := range payload.Data.Entries {
		assert.False(t, entry.IsAnonymous)
		assert.NotContains(t, entry.DisplayName, "Eve")
	}
	carol := payload.Data.Entries[0]
	assert.Equal(t, "https://example.com/carol.png", carol.Avatar)
	alice := payload.Data.Entries[1]
	assert.Equal(t, "claude-sonnet-4", alice.TopModel)
	require.NotNil(t, alice.RankDelta)
	assert.Equal(t, 0, *alice.RankDelta)
	assert.Equal(t, "https://example.com/bob.png", payload.Data.Entries[2].Avatar)
	assert.True(t, payload.Data.Entries[3].IsSelf)
	assert.True(t, payload.Data.Entries[3].IsNew)
	require.NotNil(t, payload.Data.Me)
	assert.True(t, payload.Data.Me.IsRanked)
	assert.Equal(t, "public", payload.Data.Me.Visibility)
	assert.Equal(t, 4, payload.Data.Me.Rank)
	assert.Equal(t, 3, payload.Data.Me.NextRank)
	assert.Equal(t, int64(100_001), payload.Data.Me.TokensToNext)
	assert.Equal(t, 0.0, payload.Data.Me.BeatPercent)
}

func TestGetUserLeaderboardAmountMetricRanksByQuota(t *testing.T) {
	setupLeaderboardControllerTestDB(t)
	payload := fetchLeaderboard(t, "?period=week&metric=amount", 4)
	require.True(t, payload.Success, payload.Message)
	require.NotNil(t, payload.Data)
	assert.Equal(t, "amount", payload.Data.Metric)
	assert.Equal(t, int64(1_949), payload.Data.TotalQuota)
	assert.Equal(t, []string{"#1 Carol Hidden", "#2 Alice Pro", "#3 Bobby", "#4 dave"}, payload.Data.Trend.Users)
	assert.Equal(t, "Carol Hidden", payload.Data.Entries[0].DisplayName)
	assert.Equal(t, int64(999), payload.Data.Entries[0].TotalQuota)
	assert.Equal(t, int64(500_000), payload.Data.Entries[0].TotalTokens)
	require.NotNil(t, payload.Data.Me)
	assert.True(t, payload.Data.Me.IsRanked)
	assert.Equal(t, int64(50), payload.Data.Me.TotalQuota)
	assert.Equal(t, 3, payload.Data.Me.NextRank)
	assert.Equal(t, int64(251), payload.Data.Me.QuotaToNext)
	require.NotEmpty(t, payload.Data.Trend.Points)
	assert.Equal(t, int64(999), payload.Data.Trend.Points[0].Quota)
}

func TestGetUserLeaderboardInviteMetricRanksByReferralIncome(t *testing.T) {
	setupLeaderboardControllerTestDB(t)
	db := model.DB
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", 1).Updates(map[string]any{
		"aff_history": 3000,
		"aff_count":   3,
	}).Error)
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", 2).Updates(map[string]any{
		"aff_history": 1500,
		"aff_count":   1,
	}).Error)

	payload := fetchLeaderboard(t, "?period=week&metric=invite", 2)
	require.True(t, payload.Success, payload.Message)
	require.NotNil(t, payload.Data)
	assert.Equal(t, "invite", payload.Data.Metric)
	assert.Equal(t, "all", payload.Data.Period)
	assert.Equal(t, int64(4500), payload.Data.TotalInviteQuota)
	require.Len(t, payload.Data.Entries, 2)
	assert.Equal(t, "Alice Pro", payload.Data.Entries[0].DisplayName)
	assert.Equal(t, int64(3000), payload.Data.Entries[0].InviteQuota)
	assert.Equal(t, int64(3), payload.Data.Entries[0].InviteCount)
	assert.Equal(t, int64(0), payload.Data.Entries[0].TotalTokens)
	assert.True(t, payload.Data.Entries[1].IsSelf)
	assert.Empty(t, payload.Data.Trend.Points)
	require.NotNil(t, payload.Data.Me)
	assert.True(t, payload.Data.Me.IsRanked)
	assert.Equal(t, int64(1500), payload.Data.Me.InviteQuota)
	assert.Equal(t, 1, payload.Data.Me.NextRank)
	assert.Equal(t, int64(1501), payload.Data.Me.InviteToNext)
}

func TestGetUserLeaderboardReportsPersonalStats(t *testing.T) {
	setupLeaderboardControllerTestDB(t)
	payload := fetchLeaderboard(t, "?period=week", 1)
	require.True(t, payload.Success, payload.Message)
	require.NotNil(t, payload.Data.Me)
	// Alice's best single day is at least her largest hourly row (250k unless
	// the two rows straddle a UTC midnight).
	assert.GreaterOrEqual(t, payload.Data.Me.BestDayValue, int64(200_000))
	assert.GreaterOrEqual(t, payload.Data.Me.ActiveDays, 1)
	assert.GreaterOrEqual(t, payload.Data.Me.StreakDays, 1)
}

func TestGetUserLeaderboardRejectsInvalidMetric(t *testing.T) {
	setupLeaderboardControllerTestDB(t)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Set("id", 1)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/leaderboard?period=week&metric=unknown", nil)
	GetUserLeaderboard(ctx)

	var payload userLeaderboardAPIResponse
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	assert.False(t, payload.Success)
}

func TestAdminRenameImmediatelyUpdatesCachedLeaderboard(t *testing.T) {
	setupLeaderboardControllerTestDB(t)
	before := fetchLeaderboard(t, "?period=week", 1)
	require.True(t, before.Success)
	assert.Equal(t, "Alice Pro", before.Data.Entries[1].DisplayName)

	body := `{"id":1,"username":"alice","display_name":"Alice Renamed","group":"default"}`
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Set("id", 99)
	ctx.Set("role", common.RoleAdminUser)
	ctx.Request = httptest.NewRequest(http.MethodPut, "/api/user/", bytes.NewBufferString(body))
	UpdateUser(ctx)
	var result struct {
		Success bool `json:"success"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
	require.True(t, result.Success, recorder.Body.String())

	after := fetchLeaderboard(t, "?period=week", 1)
	require.True(t, after.Success)
	assert.Equal(t, "Alice Renamed", after.Data.Entries[1].DisplayName)
	require.NotNil(t, after.Data.Me)
	assert.Equal(t, "Alice Renamed", after.Data.Me.DisplayName)
	assert.Contains(t, after.Data.Trend.Users, "#2 Alice Renamed")
}

func TestGetUserLeaderboardRejectsInvalidPeriod(t *testing.T) {
	setupLeaderboardControllerTestDB(t)

	payload := fetchLeaderboard(t, "?period=invalid", 1)
	assert.False(t, payload.Success)
	assert.Contains(t, payload.Message, "invalid leaderboard period")
}

func TestUpdateUserSettingRejectsLeaderboardVisibilityOverrides(t *testing.T) {
	setupLeaderboardControllerTestDB(t)
	for _, visibility := range []string{"hidden", "anonymous", "public", "invalid"} {
		t.Run(visibility, func(t *testing.T) {
			body := `{"notify_type":"email","leaderboard_visibility":"` + visibility + `"}`
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Set("id", 1)
			ctx.Request = httptest.NewRequest(http.MethodPut, "/api/user/setting", bytes.NewBufferString(body))
			ctx.Request.Header.Set("Content-Type", "application/json")
			UpdateUserSetting(ctx)
			var result struct {
				Success bool `json:"success"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
			assert.False(t, result.Success)
		})
	}
	user, err := model.GetUserById(1, false)
	require.NoError(t, err)
	assert.Empty(t, user.Setting)
}

// TestLeaderboardEligibilityChangesRefreshCache proves that a cached ranking is
// invalidated when an admin disables or deletes a ranked user, so the next
// leaderboard read no longer lists that account.
func TestLeaderboardEligibilityChangesRefreshCache(t *testing.T) {
	for _, action := range []string{"disable", "delete"} {
		t.Run(action, func(t *testing.T) {
			db := setupManageUserTestDB(t)
			require.NoError(t, db.AutoMigrate(&model.QuotaData{}))
			service.InvalidateUserLeaderboardCache()
			t.Cleanup(service.InvalidateUserLeaderboardCache)

			target := model.User{Username: "ranked-target", DisplayName: "Ranked Target", AffCode: "ranked-aff", Status: common.UserStatusEnabled, Group: "default"}
			require.NoError(t, db.Create(&target).Error)
			now := time.Now().Unix()
			require.NoError(t, db.Create(&model.QuotaData{UserID: target.Id, Username: target.Username, ModelName: "gpt-4o", CreatedAt: now - 3600, Count: 1, Quota: 10, TokenUsed: 100_000}).Error)

			before := fetchLeaderboard(t, "?period=week", 0)
			require.True(t, before.Success, before.Message)
			require.Len(t, before.Data.Entries, 1)

			scope := service.VerificationScopeAdminUserManage
			context := []byte(fmt.Sprintf(`{"user_id":%d,"action":"%s"}`, target.Id, action))
			if action == "delete" {
				scope = service.VerificationScopeAdminUserDelete
				context = []byte(fmt.Sprintf(`{"user_id":%d}`, target.Id))
			}
			identity, proof := manageUserProof(t, db, service.VerificationOperation{Scope: scope, Context: context})
			recorder := performVerifiedManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"%s"}`, target.Id, action), identity, proof)
			require.True(t, bytes.Contains(recorder.Body.Bytes(), []byte(`"success":true`)), recorder.Body.String())

			after := fetchLeaderboard(t, "?period=week", 0)
			require.True(t, after.Success, after.Message)
			assert.Empty(t, after.Data.Entries)
			assert.Equal(t, 0, after.Data.TotalParticipants)
		})
	}
}
