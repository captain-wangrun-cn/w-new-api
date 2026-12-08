package controller

import (
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func GetLotteries(c *gin.Context) {
	page := common.GetPageQuery(c)
	items, total, err := model.ListLotteries(c.GetInt("id"), false, page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	page.SetItems(items)
	page.SetTotal(int(total))
	common.ApiSuccess(c, page)
}

func GetAdminLotteries(c *gin.Context) {
	page := common.GetPageQuery(c)
	items, total, err := model.ListLotteries(0, true, page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	page.SetItems(items)
	page.SetTotal(int(total))
	common.ApiSuccess(c, page)
}

func CreateLottery(c *gin.Context) {
	var input model.Lottery
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorT(c, "Invalid lottery configuration")
		return
	}
	if err := model.CreateLottery(&input, c.GetInt("id")); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "lottery.create", map[string]any{
		"id":                               input.Id,
		"name":                             input.Name,
		"starts_at":                        input.StartsAt,
		"ends_at":                          input.EndsAt,
		"ticket_quota":                     input.TicketQuota,
		"min_used_quota":                   input.MinUsedQuota,
		"used_quota_window_seconds":        input.UsedQuotaWindowSeconds,
		"min_recent_used_quota":            input.MinRecentUsedQuota,
		"recent_used_quota_window_seconds": input.RecentUsedQuotaWindowSeconds,
		"bypass_usage_for_new_users":       input.BypassUsageForNewUsers,
	})
	common.ApiSuccess(c, input)
}

func SetLotteryEnabled(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Lottery is not available")
		return
	}
	var input struct {
		Enabled *bool `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&input); err != nil || input.Enabled == nil {
		common.ApiErrorT(c, "Invalid lottery configuration")
		return
	}
	if err := model.SetLotteryEnabled(id, *input.Enabled); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "lottery.update", map[string]any{"id": id, "enabled": *input.Enabled})
	common.ApiSuccess(c, nil)
}

func SetLotteryUserRules(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Lottery is not available")
		return
	}
	var input struct {
		UserRules *[]model.LotteryUserRule `json:"user_rules"`
	}
	if err := c.ShouldBindJSON(&input); err != nil || input.UserRules == nil {
		common.ApiErrorT(c, "Invalid lottery configuration")
		return
	}
	if err := model.SetLotteryUserRules(id, *input.UserRules); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "lottery.rules_update", map[string]any{"id": id, "count": len(*input.UserRules), "user_rules": *input.UserRules})
	common.ApiSuccess(c, nil)
}

func GetLotteryDraws(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Lottery is not available")
		return
	}
	page := common.GetPageQuery(c)
	items, total, err := model.ListLotteryDraws(id, page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	page.SetItems(items)
	page.SetTotal(int(total))
	common.ApiSuccess(c, page)
}

func DrawLottery(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Lottery is not available")
		return
	}
	result, err := model.DrawLottery(id, c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !result.AlreadyDrawn && result.QuotaCharged > 0 {
		model.RecordLog(c.GetInt("id"), model.LogTypeSystem, common.NewMessage("Lottery ticket charged: {{quota}}, activity {{id}}", map[string]any{"quota": logger.FormatQuota(result.QuotaCharged), "id": id}))
	}
	if !result.AlreadyDrawn && result.QuotaAwarded > 0 {
		model.RecordLog(c.GetInt("id"), model.LogTypeSystem, common.NewMessage("Lottery reward: {{quota}}, activity {{id}}", map[string]any{"quota": logger.FormatQuota(result.QuotaAwarded), "id": id}))
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}
