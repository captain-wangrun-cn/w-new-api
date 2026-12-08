package service

import (
	"fmt"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

const (
	userLeaderboardCacheTTL   = 5 * time.Minute
	userLeaderboardLimit      = 50
	userLeaderboardTrendLimit = 10
)

type UserLeaderboardEntry struct {
	Rank               int     `json:"rank"`
	PreviousRank       *int    `json:"previous_rank,omitempty"`
	RankDelta          *int    `json:"rank_delta,omitempty"`
	IsNew              bool    `json:"is_new"`
	DisplayName        string  `json:"display_name"`
	Avatar             string  `json:"avatar,omitempty"`
	IsAnonymous        bool    `json:"is_anonymous"`
	IsSelf             bool    `json:"is_self"`
	TotalTokens        int64   `json:"total_tokens"`
	TotalQuota         int64   `json:"total_quota"`
	InviteQuota        int64   `json:"invite_quota"`
	InviteCount        int64   `json:"invite_count"`
	RequestCount       int64   `json:"request_count"`
	Share              float64 `json:"share"`
	GrowthPct          float64 `json:"growth_pct"`
	TopModel           string  `json:"top_model,omitempty"`
	TopModelVendor     string  `json:"top_model_vendor,omitempty"`
	TopModelVendorIcon string  `json:"top_model_vendor_icon,omitempty"`
}

type UserLeaderboardSelf struct {
	Rank         int     `json:"rank"`
	PreviousRank *int    `json:"previous_rank,omitempty"`
	RankDelta    *int    `json:"rank_delta,omitempty"`
	TotalTokens  int64   `json:"total_tokens"`
	TotalQuota   int64   `json:"total_quota"`
	InviteQuota  int64   `json:"invite_quota"`
	InviteCount  int64   `json:"invite_count"`
	RequestCount int64   `json:"request_count"`
	Share        float64 `json:"share"`
	BeatPercent  float64 `json:"beat_percent"`
	NextRank     int     `json:"next_rank"`
	TokensToNext int64   `json:"tokens_to_next"`
	QuotaToNext  int64   `json:"quota_to_next"`
	InviteToNext int64   `json:"invite_to_next"`
	BestDayValue int64   `json:"best_day_value"`
	BestDayTs    int64   `json:"best_day_ts"`
	ActiveDays   int     `json:"active_days"`
	StreakDays   int     `json:"streak_days"`
	Visibility   string  `json:"visibility"`
	IsRanked     bool    `json:"is_ranked"`
	TopModel     string  `json:"top_model,omitempty"`
	DisplayName  string  `json:"display_name"`
	Avatar       string  `json:"avatar,omitempty"`
}

type UserLeaderboardTrendPoint struct {
	Ts          string `json:"ts"`
	Label       string `json:"label"`
	Rank        int    `json:"rank"`
	DisplayName string `json:"display_name"`
	Tokens      int64  `json:"tokens"`
	Quota       int64  `json:"quota"`
}

type UserLeaderboardTrendSeries struct {
	Points  []UserLeaderboardTrendPoint `json:"points"`
	Users   []string                    `json:"users"`
	Buckets int                         `json:"buckets"`
}

type UserLeaderboardResponse struct {
	Period            string                     `json:"period"`
	Metric            string                     `json:"metric"`
	UpdatedAt         int64                      `json:"updated_at"`
	DataExportEnabled bool                       `json:"data_export_enabled"`
	TotalParticipants int                        `json:"total_participants"`
	TotalTokens       int64                      `json:"total_tokens"`
	TotalQuota        int64                      `json:"total_quota"`
	TotalInviteQuota  int64                      `json:"total_invite_quota"`
	Entries           []UserLeaderboardEntry     `json:"entries"`
	Me                *UserLeaderboardSelf       `json:"me,omitempty"`
	Trend             UserLeaderboardTrendSeries `json:"trend"`
}

type userLeaderboardPeriodConfig struct {
	id          string
	duration    time.Duration
	bucketSize  int64
	labelLayout string
	hasPrevious bool
}

type cachedRankedUser struct {
	userID int
	entry  UserLeaderboardEntry
}

type userLeaderboardSnapshot struct {
	period       string
	metric       string
	updatedAt    int64
	totalTokens  int64
	totalQuota   int64
	totalInvite  int64
	visibleUsers []cachedRankedUser
	trend        UserLeaderboardTrendSeries
	modelMeta    map[string]rankingModelMeta
	startTime    int64
	endTime      int64
}

type userLeaderboardCacheItem struct {
	expiresAt time.Time
	snapshot  *userLeaderboardSnapshot
}

var (
	userLeaderboardCacheMu         sync.RWMutex
	userLeaderboardCache           = map[string]userLeaderboardCacheItem{}
	userLeaderboardCacheGeneration uint64
)

// InvalidateUserLeaderboardCache clears all cached leaderboard periods.
// Call this when user profiles or leaderboard eligibility change.
func InvalidateUserLeaderboardCache() {
	userLeaderboardCacheMu.Lock()
	userLeaderboardCache = map[string]userLeaderboardCacheItem{}
	userLeaderboardCacheGeneration++
	userLeaderboardCacheMu.Unlock()
}

func userLeaderboardConfig(period string) (userLeaderboardPeriodConfig, error) {
	switch strings.TrimSpace(period) {
	case "", "week":
		return userLeaderboardPeriodConfig{
			id:          "week",
			duration:    7 * 24 * time.Hour,
			bucketSize:  24 * 3600,
			labelLayout: "Jan 2",
			hasPrevious: true,
		}, nil
	case "day", "today":
		return userLeaderboardPeriodConfig{
			id:          "day",
			duration:    24 * time.Hour,
			bucketSize:  3600,
			labelLayout: "15:04",
			hasPrevious: true,
		}, nil
	case "month":
		return userLeaderboardPeriodConfig{
			id:          "month",
			duration:    30 * 24 * time.Hour,
			bucketSize:  24 * 3600,
			labelLayout: "Jan 2",
			hasPrevious: true,
		}, nil
	case "all":
		return userLeaderboardPeriodConfig{
			id:          "all",
			duration:    0,
			bucketSize:  7 * 24 * 3600,
			labelLayout: "Jan 2",
			hasPrevious: false,
		}, nil
	default:
		return userLeaderboardPeriodConfig{}, fmt.Errorf("invalid leaderboard period: %s", period)
	}
}

func GetUserLeaderboard(period string, metric string, currentUserID int) (*UserLeaderboardResponse, error) {
	normalizedMetric, err := normalizeLeaderboardMetric(metric)
	if err != nil {
		return nil, err
	}
	// Referral income has no per-period ledger, so the invite board is always
	// all-time and ignores the requested period.
	if normalizedMetric == model.LeaderboardMetricInvite {
		period = "all"
	}
	config, err := userLeaderboardConfig(period)
	if err != nil {
		return nil, err
	}

	now := time.Now()
	snapshot, err := getOrBuildUserLeaderboardSnapshot(config, normalizedMetric, now)
	if err != nil {
		return nil, err
	}

	return buildUserLeaderboardView(snapshot, currentUserID), nil
}

func normalizeLeaderboardMetric(metric string) (string, error) {
	switch strings.TrimSpace(metric) {
	case "", model.LeaderboardMetricTokens:
		return model.LeaderboardMetricTokens, nil
	case model.LeaderboardMetricAmount:
		return model.LeaderboardMetricAmount, nil
	case model.LeaderboardMetricInvite:
		return model.LeaderboardMetricInvite, nil
	default:
		return "", fmt.Errorf("invalid leaderboard metric: %s", metric)
	}
}

func leaderboardRowValue(row model.UserLeaderboardTotal, metric string) int64 {
	if metric == model.LeaderboardMetricAmount {
		return row.TotalQuota
	}
	return row.TotalTokens
}

func getOrBuildUserLeaderboardSnapshot(config userLeaderboardPeriodConfig, metric string, now time.Time) (*userLeaderboardSnapshot, error) {
	cacheKey := config.id + ":" + metric
	userLeaderboardCacheMu.RLock()
	if item, ok := userLeaderboardCache[cacheKey]; ok && now.Before(item.expiresAt) {
		userLeaderboardCacheMu.RUnlock()
		return item.snapshot, nil
	}
	generation := userLeaderboardCacheGeneration
	userLeaderboardCacheMu.RUnlock()

	snapshot, err := buildUserLeaderboardSnapshot(config, metric, now)
	if err != nil {
		return nil, err
	}

	userLeaderboardCacheMu.Lock()
	// Do not restore stale profile data if a rename invalidated this in-flight build.
	if generation == userLeaderboardCacheGeneration {
		userLeaderboardCache[cacheKey] = userLeaderboardCacheItem{
			expiresAt: now.Add(userLeaderboardCacheTTL),
			snapshot:  snapshot,
		}
	}
	userLeaderboardCacheMu.Unlock()

	return snapshot, nil
}

func buildUserLeaderboardSnapshot(config userLeaderboardPeriodConfig, metric string, now time.Time) (*userLeaderboardSnapshot, error) {
	if metric == model.LeaderboardMetricInvite {
		return buildUserLeaderboardInviteSnapshot(config, now)
	}

	var startTime, endTime int64
	if config.duration > 0 {
		endTime = now.Unix()
		startTime = now.Add(-config.duration).Unix()
	}

	currentTotals, err := model.GetUserLeaderboardTotals(startTime, endTime, metric)
	if err != nil {
		return nil, err
	}

	var previousTotals []model.UserLeaderboardTotal
	if config.hasPrevious {
		prevEnd := startTime - 1
		prevStart := time.Unix(startTime, 0).Add(-config.duration).Unix()
		previousTotals, err = model.GetUserLeaderboardTotals(prevStart, prevEnd, metric)
		if err != nil {
			return nil, err
		}
	}

	// Collect user IDs from both current and previous periods so the profile lookup covers every ranked row.
	idSet := make(map[int]struct{}, len(currentTotals)+len(previousTotals))
	allIDs := make([]int, 0, len(currentTotals)+len(previousTotals))
	for _, row := range currentTotals {
		if _, ok := idSet[row.UserID]; !ok {
			idSet[row.UserID] = struct{}{}
			allIDs = append(allIDs, row.UserID)
		}
	}
	for _, row := range previousTotals {
		if _, ok := idSet[row.UserID]; !ok {
			idSet[row.UserID] = struct{}{}
			allIDs = append(allIDs, row.UserID)
		}
	}

	profiles, err := model.GetUsersForLeaderboard(allIDs)
	if err != nil {
		return nil, err
	}

	// Build previous period rank/value maps among visible enabled users.
	prevRanks := make(map[int]int)
	prevValues := make(map[int]int64)
	if config.hasPrevious {
		prevRank := 0
		for _, row := range previousTotals {
			if _, ok := profiles[row.UserID]; !ok {
				continue
			}
			prevRank++
			prevRanks[row.UserID] = prevRank
			prevValues[row.UserID] = leaderboardRowValue(row, metric)
		}
	}

	// Build visible ranked list & totals.
	visibleRows := make([]model.UserLeaderboardTotal, 0, len(currentTotals))
	totalVisibleTokens := int64(0)
	totalVisibleQuota := int64(0)
	for _, row := range currentTotals {
		if _, ok := profiles[row.UserID]; !ok {
			continue
		}
		visibleRows = append(visibleRows, row)
		totalVisibleTokens += row.TotalTokens
		totalVisibleQuota += row.TotalQuota
	}
	totalVisibleValue := totalVisibleTokens
	if metric == model.LeaderboardMetricAmount {
		totalVisibleValue = totalVisibleQuota
	}

	// Fetch top models for top 50 visible users and trend buckets for top 10 visible users.
	topCount := min(len(visibleRows), userLeaderboardLimit)
	topUserIDs := make([]int, 0, topCount)
	for i := range topCount {
		topUserIDs = append(topUserIDs, visibleRows[i].UserID)
	}

	topModelByUser := make(map[int]string, topCount)
	if len(topUserIDs) > 0 {
		modelTotals, err := model.GetUserLeaderboardModelTotals(topUserIDs, startTime, endTime, metric)
		if err != nil {
			return nil, err
		}
		for _, mt := range modelTotals {
			if _, exists := topModelByUser[mt.UserID]; !exists {
				topModelByUser[mt.UserID] = mt.ModelName
			}
		}
	}

	meta := buildRankingModelMeta()

	visibleUsers := make([]cachedRankedUser, 0, len(visibleRows))
	for idx, row := range visibleRows {
		rank := idx + 1
		profile := profiles[row.UserID]

		rawName := strings.TrimSpace(profile.DisplayName)
		if rawName == "" {
			rawName = profile.Username
		}
		displayName := rawName
		avatar := profile.Avatar

		var prevRankPtr *int
		var deltaPtr *int
		isNew := false
		growthPct := 0.0
		if config.hasPrevious {
			if prevRank, ok := prevRanks[row.UserID]; ok {
				pr := prevRank
				prevRankPtr = &pr
				delta := prevRank - rank
				deltaPtr = &delta
			} else {
				isNew = true
			}
			growthPct = rankingGrowthPct(leaderboardRowValue(row, metric), prevValues[row.UserID])
		}

		topModel := topModelByUser[row.UserID]
		topVendor := ""
		topVendorIcon := ""
		if topModel != "" {
			m := modelMeta(topModel, meta)
			topVendor = m.vendor
			topVendorIcon = m.vendorIcon
		}

		visibleUsers = append(visibleUsers, cachedRankedUser{
			userID: row.UserID,
			entry: UserLeaderboardEntry{
				Rank:               rank,
				PreviousRank:       prevRankPtr,
				RankDelta:          deltaPtr,
				IsNew:              isNew,
				DisplayName:        displayName,
				Avatar:             avatar,
				IsAnonymous:        false,
				TotalTokens:        row.TotalTokens,
				TotalQuota:         row.TotalQuota,
				RequestCount:       row.TotalCount,
				Share:              rankingShare(leaderboardRowValue(row, metric), totalVisibleValue),
				GrowthPct:          growthPct,
				TopModel:           topModel,
				TopModelVendor:     topVendor,
				TopModelVendorIcon: topVendorIcon,
			},
		})
	}

	trendCount := min(len(visibleUsers), userLeaderboardTrendLimit)
	trendUserIDs := make([]int, 0, trendCount)
	trendUserLabels := make([]string, 0, trendCount)
	for i := range trendCount {
		u := visibleUsers[i]
		trendUserIDs = append(trendUserIDs, u.userID)
		trendUserLabels = append(trendUserLabels, formatTrendUserLabel(u.entry.Rank, u.entry.DisplayName))
	}

	trend := UserLeaderboardTrendSeries{
		Points:  []UserLeaderboardTrendPoint{},
		Users:   trendUserLabels,
		Buckets: 0,
	}
	if len(trendUserIDs) > 0 {
		buckets, err := model.GetUserLeaderboardBuckets(trendUserIDs, startTime, endTime, config.bucketSize)
		if err != nil {
			return nil, err
		}
		trend = buildUserLeaderboardTrend(buckets, visibleUsers[:trendCount], config)
	}

	return &userLeaderboardSnapshot{
		period:       config.id,
		metric:       metric,
		updatedAt:    now.Unix(),
		totalTokens:  totalVisibleTokens,
		totalQuota:   totalVisibleQuota,
		visibleUsers: visibleUsers,
		trend:        trend,
		modelMeta:    meta,
		startTime:    startTime,
		endTime:      endTime,
	}, nil
}

func buildUserLeaderboardInviteSnapshot(config userLeaderboardPeriodConfig, now time.Time) (*userLeaderboardSnapshot, error) {
	totals, err := model.GetUserLeaderboardInviteTotals()
	if err != nil {
		return nil, err
	}

	visibleRows := totals
	if len(visibleRows) > userLeaderboardLimit {
		visibleRows = visibleRows[:userLeaderboardLimit]
	}

	totalInvite := int64(0)
	for _, row := range totals {
		totalInvite += row.InviteQuota
	}

	visibleUsers := make([]cachedRankedUser, 0, len(visibleRows))
	for idx, row := range visibleRows {
		displayName := strings.TrimSpace(row.DisplayName)
		if displayName == "" {
			displayName = row.Username
		}
		visibleUsers = append(visibleUsers, cachedRankedUser{
			userID: row.UserID,
			entry: UserLeaderboardEntry{
				Rank:        idx + 1,
				DisplayName: displayName,
				Avatar:      row.Avatar,
				InviteQuota: row.InviteQuota,
				InviteCount: row.InviteCount,
				Share:       rankingShare(row.InviteQuota, totalInvite),
				IsAnonymous: false,
			},
		})
	}

	return &userLeaderboardSnapshot{
		period:       config.id,
		metric:       model.LeaderboardMetricInvite,
		updatedAt:    now.Unix(),
		totalInvite:  totalInvite,
		visibleUsers: visibleUsers,
		trend: UserLeaderboardTrendSeries{
			Points:  []UserLeaderboardTrendPoint{},
			Users:   []string{},
			Buckets: 0,
		},
	}, nil
}

func buildUserLeaderboardTrend(buckets []model.UserLeaderboardBucket, topUsers []cachedRankedUser, config userLeaderboardPeriodConfig) UserLeaderboardTrendSeries {
	users := make([]string, 0, len(topUsers))
	labelByUserID := make(map[int]string, len(topUsers))
	rankByUserID := make(map[int]int, len(topUsers))
	for _, u := range topUsers {
		label := formatTrendUserLabel(u.entry.Rank, u.entry.DisplayName)
		users = append(users, label)
		labelByUserID[u.userID] = label
		rankByUserID[u.userID] = u.entry.Rank
	}

	bucketSet := make(map[int64]struct{})
	tokensByBucketAndUser := make(map[int64]map[int]int64)
	quotaByBucketAndUser := make(map[int64]map[int]int64)
	for _, item := range buckets {
		if _, ok := labelByUserID[item.UserID]; !ok {
			continue
		}
		bucketSet[item.Bucket] = struct{}{}
		if _, ok := tokensByBucketAndUser[item.Bucket]; !ok {
			tokensByBucketAndUser[item.Bucket] = make(map[int]int64)
			quotaByBucketAndUser[item.Bucket] = make(map[int]int64)
		}
		tokensByBucketAndUser[item.Bucket][item.UserID] += item.Tokens
		quotaByBucketAndUser[item.Bucket][item.UserID] += item.Quota
	}

	sortedBuckets := sortedRankingBuckets(bucketSet)
	points := make([]UserLeaderboardTrendPoint, 0, len(sortedBuckets)*len(topUsers))
	for _, bucket := range sortedBuckets {
		ts := rankingBucketTs(bucket)
		label := time.Unix(bucket, 0).Format(config.labelLayout)
		for _, u := range topUsers {
			points = append(points, UserLeaderboardTrendPoint{
				Ts:          ts,
				Label:       label,
				Rank:        rankByUserID[u.userID],
				DisplayName: labelByUserID[u.userID],
				Tokens:      tokensByBucketAndUser[bucket][u.userID],
				Quota:       quotaByBucketAndUser[bucket][u.userID],
			})
		}
	}

	return UserLeaderboardTrendSeries{
		Points:  points,
		Users:   users,
		Buckets: len(sortedBuckets),
	}
}

func buildUserLeaderboardView(snapshot *userLeaderboardSnapshot, currentUserID int) *UserLeaderboardResponse {
	topCount := min(len(snapshot.visibleUsers), userLeaderboardLimit)
	entries := make([]UserLeaderboardEntry, 0, topCount)
	for i := range topCount {
		entry := snapshot.visibleUsers[i].entry
		if currentUserID > 0 && snapshot.visibleUsers[i].userID == currentUserID {
			entry.IsSelf = true
		}
		entries = append(entries, entry)
	}

	resp := &UserLeaderboardResponse{
		Period:            snapshot.period,
		Metric:            snapshot.metric,
		UpdatedAt:         snapshot.updatedAt,
		DataExportEnabled: common.DataExportEnabled,
		TotalParticipants: len(snapshot.visibleUsers),
		TotalTokens:       snapshot.totalTokens,
		TotalQuota:        snapshot.totalQuota,
		TotalInviteQuota:  snapshot.totalInvite,
		Entries:           entries,
		Trend:             snapshot.trend,
	}

	if currentUserID > 0 {
		resp.Me = buildUserLeaderboardSelf(snapshot, currentUserID)
		if resp.Me != nil {
			attachLeaderboardPersonalStats(resp.Me, currentUserID, snapshot.metric)
		}
	}

	return resp
}

// attachLeaderboardPersonalStats adds long-tail self-competition stats (personal
// best day, active days, current streak) so users below the podium still have a
// reason to keep using the service. Best-effort: stats are left zero on error.
func attachLeaderboardPersonalStats(me *UserLeaderboardSelf, userID int, metric string) {
	const daySize = int64(24 * 3600)
	daily, err := model.GetUserLeaderboardDailyUsage([]int{userID}, 0)
	if err != nil {
		return
	}

	bestValue := int64(0)
	bestDay := int64(0)
	daySet := make(map[int64]struct{}, len(daily))
	for _, d := range daily {
		daySet[d.Day] = struct{}{}
		value := d.TotalTokens
		if metric == model.LeaderboardMetricAmount {
			value = d.TotalQuota
		} else if metric == model.LeaderboardMetricInvite {
			// Referral income has no daily ledger; skip best-day tracking.
			value = 0
		}
		if value > bestValue {
			bestValue = value
			bestDay = d.Day
		}
	}

	me.ActiveDays = len(daySet)
	me.BestDayValue = bestValue
	me.BestDayTs = bestDay
	me.StreakDays = leaderboardStreakDays(daySet, time.Now().Unix(), daySize)
}

// leaderboardStreakDays counts consecutive active days ending today, tolerating
// the most recent active day being yesterday (the current day may not be logged yet).
func leaderboardStreakDays(daySet map[int64]struct{}, now int64, daySize int64) int {
	if len(daySet) == 0 {
		return 0
	}
	today := now - (now % daySize)
	start := today
	if _, ok := daySet[today]; !ok {
		if _, ok := daySet[today-daySize]; !ok {
			return 0
		}
		start = today - daySize
	}
	streak := 0
	for day := start; ; day -= daySize {
		if _, ok := daySet[day]; !ok {
			break
		}
		streak++
	}
	return streak
}

func buildUserLeaderboardSelf(snapshot *userLeaderboardSnapshot, currentUserID int) *UserLeaderboardSelf {
	totalParticipants := len(snapshot.visibleUsers)
	for idx, item := range snapshot.visibleUsers {
		if item.userID != currentUserID {
			continue
		}
		beatPercent := 0.0
		if totalParticipants > 1 {
			beatPercent = math.Round(float64(totalParticipants-item.entry.Rank)/float64(totalParticipants-1)*1000) / 10
		} else if totalParticipants == 1 {
			beatPercent = 100
		}

		nextRank := 0
		tokensToNext := int64(0)
		valueToNext := int64(0)
		inviteToNext := int64(0)
		if idx > 0 {
			prev := snapshot.visibleUsers[idx-1]
			nextRank = prev.entry.Rank
			diff := prev.entry.TotalTokens - item.entry.TotalTokens
			if diff >= 0 {
				tokensToNext = diff + 1
			}
			quotaDiff := prev.entry.TotalQuota - item.entry.TotalQuota
			if quotaDiff >= 0 {
				valueToNext = quotaDiff + 1
			}
			inviteDiff := prev.entry.InviteQuota - item.entry.InviteQuota
			if inviteDiff >= 0 {
				inviteToNext = inviteDiff + 1
			}
		}

		return &UserLeaderboardSelf{
			Rank:         item.entry.Rank,
			PreviousRank: item.entry.PreviousRank,
			RankDelta:    item.entry.RankDelta,
			TotalTokens:  item.entry.TotalTokens,
			TotalQuota:   item.entry.TotalQuota,
			InviteQuota:  item.entry.InviteQuota,
			InviteCount:  item.entry.InviteCount,
			RequestCount: item.entry.RequestCount,
			Share:        item.entry.Share,
			BeatPercent:  beatPercent,
			NextRank:     nextRank,
			TokensToNext: tokensToNext,
			QuotaToNext:  valueToNext,
			InviteToNext: inviteToNext,
			Visibility:   "public",
			IsRanked:     true,
			TopModel:     item.entry.TopModel,
			DisplayName:  item.entry.DisplayName,
			Avatar:       item.entry.Avatar,
		}
	}

	// Current user has no token usage in this period.
	profile, err := model.GetUserById(currentUserID, false)
	if err != nil || profile == nil {
		return nil
	}
	displayName := strings.TrimSpace(profile.DisplayName)
	if displayName == "" {
		displayName = profile.Username
	}

	nextRank := 0
	tokensToNext := int64(0)
	quotaToNext := int64(0)
	inviteToNext := int64(0)
	if totalParticipants > 0 {
		// Unranked because no usage this period: need to beat the last visible entry.
		lastEntry := snapshot.visibleUsers[totalParticipants-1].entry
		nextRank = lastEntry.Rank
		tokensToNext = lastEntry.TotalTokens + 1
		quotaToNext = lastEntry.TotalQuota + 1
		inviteToNext = lastEntry.InviteQuota + 1
	}

	return &UserLeaderboardSelf{
		Rank:         0,
		TotalTokens:  0,
		TotalQuota:   0,
		InviteQuota:  0,
		InviteCount:  0,
		RequestCount: 0,
		Share:        0,
		BeatPercent:  0,
		NextRank:     nextRank,
		TokensToNext: tokensToNext,
		QuotaToNext:  quotaToNext,
		InviteToNext: inviteToNext,
		Visibility:   "public",
		IsRanked:     false,
		DisplayName:  displayName,
		Avatar:       profile.Avatar,
	}
}

func formatTrendUserLabel(rank int, displayName string) string {
	return fmt.Sprintf("#%d %s", rank, displayName)
}
