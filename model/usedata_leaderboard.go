package model

import (
	"fmt"

	"github.com/QuantumNous/new-api/common"
)

const (
	LeaderboardMetricTokens = "tokens"
	LeaderboardMetricAmount = "amount"
	LeaderboardMetricInvite = "invite"
)

type UserLeaderboardTotal struct {
	UserID      int   `json:"user_id"`
	TotalTokens int64 `json:"total_tokens"`
	TotalQuota  int64 `json:"total_quota"`
	TotalCount  int64 `json:"total_count"`
}

type UserLeaderboardModelTotal struct {
	UserID      int    `json:"user_id"`
	ModelName   string `json:"model_name"`
	TotalTokens int64  `json:"total_tokens"`
	TotalQuota  int64  `json:"total_quota"`
}

type UserLeaderboardInviteTotal struct {
	UserID      int    `json:"user_id"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Avatar      string `json:"avatar"`
	InviteQuota int64  `json:"invite_quota"`
	InviteCount int64  `json:"invite_count"`
}

type UserLeaderboardBucket struct {
	UserID int   `json:"user_id"`
	Bucket int64 `json:"bucket"`
	Tokens int64 `json:"tokens"`
	Quota  int64 `json:"quota"`
}

type UserLeaderboardProfile struct {
	Id          int
	Username    string
	DisplayName string
	Avatar      string
	Setting     string
	Status      int
}

func leaderboardOrderColumn(metric string) string {
	if metric == LeaderboardMetricAmount {
		return "quota"
	}
	return "token_used"
}

func GetUserLeaderboardTotals(startTime int64, endTime int64, metric string) ([]UserLeaderboardTotal, error) {
	var rows []UserLeaderboardTotal
	query := DB.Table("quota_data").
		Select("user_id, sum(token_used) as total_tokens, sum(quota) as total_quota, sum(count) as total_count").
		Where("user_id > 0").
		Group("user_id").
		Having("sum(token_used) > 0 OR sum(quota) > 0").
		Order(fmt.Sprintf("sum(%s) DESC, user_id ASC", leaderboardOrderColumn(metric)))
	query = applyRankingQuotaTimeRange(query, startTime, endTime)
	err := query.Find(&rows).Error
	return rows, err
}

func GetUserLeaderboardModelTotals(userIDs []int, startTime int64, endTime int64, metric string) ([]UserLeaderboardModelTotal, error) {
	if len(userIDs) == 0 {
		return nil, nil
	}
	var rows []UserLeaderboardModelTotal
	query := DB.Table("quota_data").
		Select("user_id, model_name, sum(token_used) as total_tokens, sum(quota) as total_quota").
		Where("user_id IN ? AND model_name <> ''", userIDs).
		Group("user_id, model_name").
		Having("sum(token_used) > 0 OR sum(quota) > 0").
		Order(fmt.Sprintf("user_id ASC, sum(%s) DESC, model_name ASC", leaderboardOrderColumn(metric)))
	query = applyRankingQuotaTimeRange(query, startTime, endTime)
	err := query.Find(&rows).Error
	return rows, err
}

func GetUserLeaderboardBuckets(userIDs []int, startTime int64, endTime int64, bucketSize int64) ([]UserLeaderboardBucket, error) {
	if len(userIDs) == 0 {
		return nil, nil
	}
	if bucketSize <= 0 {
		bucketSize = 3600
	}
	bucketExpr := rankingBucketExpr(bucketSize)
	var rows []UserLeaderboardBucket
	query := DB.Table("quota_data").
		Select(fmt.Sprintf("user_id, %s as bucket, sum(token_used) as tokens, sum(quota) as quota", bucketExpr)).
		Where("user_id IN ?", userIDs).
		Group(fmt.Sprintf("user_id, %s", bucketExpr)).
		Having("sum(token_used) > 0 OR sum(quota) > 0").
		Order("bucket ASC")
	query = applyRankingQuotaTimeRange(query, startTime, endTime)
	err := query.Find(&rows).Error
	return rows, err
}

// GetUserLeaderboardInviteTotals ranks enabled users by lifetime referral
// income (aff_history). Referral income has no per-period ledger, so this board
// is inherently all-time.
func GetUserLeaderboardInviteTotals() ([]UserLeaderboardInviteTotal, error) {
	var rows []UserLeaderboardInviteTotal
	err := DB.Model(&User{}).
		Select("id as user_id, username, display_name, avatar, aff_history as invite_quota, aff_count as invite_count").
		Where("status = ? AND aff_history > 0", common.UserStatusEnabled).
		Order("aff_history DESC, id ASC").
		Find(&rows).Error
	return rows, err
}

// UserLeaderboardDailyUsage is one user's usage aggregated per day.
type UserLeaderboardDailyUsage struct {
	UserID      int   `json:"user_id"`
	Day         int64 `json:"day_bucket" gorm:"column:day_bucket"`
	TotalTokens int64 `json:"total_tokens"`
	TotalQuota  int64 `json:"total_quota"`
}

// GetUserLeaderboardDailyUsage returns per-day usage for the given users since
// startTime, ranked later in the service. Day buckets are aligned to UTC days.
func GetUserLeaderboardDailyUsage(userIDs []int, startTime int64) ([]UserLeaderboardDailyUsage, error) {
	if len(userIDs) == 0 {
		return nil, nil
	}
	const daySize = int64(24 * 3600)
	var rows []UserLeaderboardDailyUsage
	query := DB.Table("quota_data").
		Select(fmt.Sprintf("user_id, %s as day_bucket, sum(token_used) as total_tokens, sum(quota) as total_quota", rankingBucketExpr(daySize))).
		Where("user_id IN ?", userIDs).
		Group(fmt.Sprintf("user_id, %s", rankingBucketExpr(daySize))).
		Having("sum(token_used) > 0 OR sum(quota) > 0").
		Order("day_bucket ASC")
	query = applyRankingQuotaTimeRange(query, startTime, 0)
	err := query.Find(&rows).Error
	return rows, err
}

func GetUsersForLeaderboard(userIDs []int) (map[int]UserLeaderboardProfile, error) {
	profiles := make(map[int]UserLeaderboardProfile, len(userIDs))
	if len(userIDs) == 0 {
		return profiles, nil
	}
	const chunkSize = 500
	for start := 0; start < len(userIDs); start += chunkSize {
		end := min(start+chunkSize, len(userIDs))
		var rows []UserLeaderboardProfile
		err := DB.Model(&User{}).
			Select("id, username, display_name, avatar, setting, status").
			Where("id IN ? AND status = ?", userIDs[start:end], common.UserStatusEnabled).
			Find(&rows).Error
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			profiles[row.Id] = row
		}
	}
	return profiles, nil
}
