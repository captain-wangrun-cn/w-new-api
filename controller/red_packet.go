package controller

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

func GetRedPackets(c *gin.Context) {
	page := common.GetPageQuery(c)
	userId := c.GetInt("id")
	items, total, err := model.ListRedPackets(userId, page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	status, err := model.GetRedPacketStatusSummary()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	subscription, err := model.GetUserRedPacketSubscription(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items":        items,
			"total":        total,
			"page":         page.Page,
			"page_size":    page.PageSize,
			"status":       status,
			"subscription": subscription,
		},
	})
}

func GetRedPacketDetail(c *gin.Context) {
	code := c.Param("code")
	packet, err := model.GetRedPacketByCode(code, c.GetInt("id"))
	if err != nil {
		if errors.Is(err, model.ErrRedPacketNotFound) {
			common.ApiErrorStatus(c, http.StatusNotFound, err)
			return
		}
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, packet)
}

func CreateRedPacket(c *gin.Context) {
	var input struct {
		TotalQuota int64  `json:"total_quota"`
		TotalCount int    `json:"total_count"`
		Type       string `json:"type"`
		Greeting   string `json:"greeting"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorT(c, "Invalid red packet configuration")
		return
	}
	userId := c.GetInt("id")
	packet, err := model.CreateRedPacket(userId, input.TotalQuota, input.TotalCount, input.Type, input.Greeting)
	if err != nil {
		if errors.Is(err, model.ErrRedPacketMinAmount) {
			minQuota := operation_setting.RedPacketMinQuota()
			common.ApiErrorT(c, "Minimum red packet amount is {{min}}", map[string]any{"min": logger.FormatQuota(int(minQuota))})
			return
		}
		if errors.Is(err, model.ErrRedPacketMaxAmount) {
			maxQuota := operation_setting.RedPacketMaxQuota()
			common.ApiErrorT(c, "Maximum red packet amount is {{max}}", map[string]any{"max": logger.FormatQuota(int(maxQuota))})
			return
		}
		common.ApiError(c, err)
		return
	}
	model.RecordLog(userId, model.LogTypeSystem, common.NewMessage("Sent balance red packet: {{quota}}, {{count}} shares", map[string]any{
		"quota": logger.FormatQuota(int(packet.TotalQuota)),
		"count": packet.TotalCount,
	}))

	event := service.BuildRedPacketNotifyEvent(
		"red_packet.created",
		packet.Id,
		packet.Code,
		packet.SenderId,
		packet.SenderUsername,
		packet.SenderDisplayName,
		packet.SenderAvatar,
		packet.TotalQuota,
		packet.TotalCount,
		packet.Type,
		packet.Greeting,
		packet.PacketDate,
		packet.CreatedAt,
	)
	go func() {
		if notifyErr := service.SendRedPacketWebhookNotify(event); notifyErr != nil {
			common.SysError(common.LogText("failed to send red packet webhook notification: %s", notifyErr.Error()))
		}
		if emailErr := service.SendRedPacketEmailNotifications(event); emailErr != nil {
			common.SysError(common.LogText("failed to send red packet email notifications: %s", emailErr.Error()))
		}
	}()

	common.ApiSuccess(c, packet)
}

func ClaimRedPacket(c *gin.Context) {
	code := c.Param("code")
	userId := c.GetInt("id")
	claim, err := model.ClaimRedPacket(code, userId)
	if err != nil {
		if errors.Is(err, model.ErrRedPacketNotFound) {
			common.ApiErrorStatus(c, http.StatusNotFound, err)
			return
		}
		common.ApiError(c, err)
		return
	}
	if !claim.AlreadyClaimed && claim.QuotaAwarded > 0 {
		model.RecordLog(userId, model.LogTypeSystem, common.NewMessage("Claimed balance red packet: {{quota}}", map[string]any{
			"quota": logger.FormatQuota(int(claim.QuotaAwarded)),
		}))
	}
	common.ApiSuccess(c, claim)
}

func TestRedPacketWebhook(c *gin.Context) {
	userId := c.GetInt("id")
	user, err := model.GetSelfUserById(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := service.SendTestRedPacketWebhook(user.Id, user.Username, user.DisplayName, user.Avatar); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccessT(c, "Test notification sent successfully", nil)
}

func respondRedPacketCancelError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, model.ErrRedPacketNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, err)
	case errors.Is(err, model.ErrRedPacketForbidden):
		common.ApiErrorStatus(c, http.StatusForbidden, err)
	case errors.Is(err, model.ErrRedPacketAlreadyCancelled):
		common.ApiErrorT(c, "Red packet has already been cancelled")
	case errors.Is(err, model.ErrRedPacketEmpty):
		common.ApiErrorT(c, "All red packet shares have already been claimed")
	default:
		common.ApiError(c, err)
	}
}

func recordRedPacketCancelLogs(operatorId int, isAdmin bool, packet *model.RedPacket) {
	model.RecordLog(packet.SenderId, model.LogTypeSystem, common.NewMessage("Refunded unclaimed balance red packet: {{quota}}", map[string]any{
		"quota": logger.FormatQuota(int(packet.RefundedQuota)),
	}))
	if isAdmin && operatorId != packet.SenderId {
		model.RecordLog(operatorId, model.LogTypeManage, common.NewMessage("Cancelled red packet {{code}} and refunded {{quota}}", map[string]any{
			"code":  packet.Code,
			"quota": logger.FormatQuota(int(packet.RefundedQuota)),
		}))
	}
}

func CancelRedPacket(c *gin.Context) {
	code := c.Param("code")
	userId := c.GetInt("id")
	isAdmin := c.GetInt("role") >= common.RoleAdminUser
	var input struct {
		ReleaseDailySlot bool `json:"release_daily_slot"`
	}
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&input); err != nil {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
	}
	packet, err := model.CancelRedPacket(0, code, userId, isAdmin, input.ReleaseDailySlot)
	if err != nil {
		respondRedPacketCancelError(c, err)
		return
	}
	recordRedPacketCancelLogs(userId, isAdmin, packet)
	common.ApiSuccess(c, packet)
}

func UpdateRedPacketSubscription(c *gin.Context) {
	var input struct {
		Subscribed bool `json:"subscribed"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	userId := c.GetInt("id")
	currentSub, err := model.GetUserRedPacketSubscription(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if input.Subscribed && !currentSub.HasEmail {
		common.ApiErrorT(c, "Please bind an email address in Personal Settings before subscribing")
		return
	}
	if err := model.UpdateUserRedPacketSubscription(userId, input.Subscribed); err != nil {
		common.ApiError(c, err)
		return
	}
	updatedSub, err := model.GetUserRedPacketSubscription(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, updatedSub)
}

func AdminListRedPackets(c *gin.Context) {
	page := common.GetPageQuery(c)
	statusFilter := c.Query("status")
	keyword := c.Query("keyword")
	items, total, err := model.AdminListRedPackets(statusFilter, keyword, page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	status, err := model.GetRedPacketStatusSummary()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items":     items,
			"total":     total,
			"page":      page.Page,
			"page_size": page.PageSize,
			"status":    status,
		},
	})
}

func AdminCancelRedPacket(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var input struct {
		ReleaseDailySlot bool `json:"release_daily_slot"`
	}
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&input); err != nil {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
	}
	operatorId := c.GetInt("id")
	packet, err := model.CancelRedPacket(id, "", operatorId, true, input.ReleaseDailySlot)
	if err != nil {
		respondRedPacketCancelError(c, err)
		return
	}
	recordRedPacketCancelLogs(operatorId, true, packet)
	common.ApiSuccess(c, packet)
}

func AdminDeleteRedPacket(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.DeleteRedPacketByAdmin(id); err != nil {
		switch {
		case errors.Is(err, model.ErrRedPacketNotFound):
			common.ApiErrorStatus(c, http.StatusNotFound, err)
		case errors.Is(err, model.ErrRedPacketCannotDeleteActive):
			common.ApiErrorT(c, "Cancel and refund active red packet before deleting")
		default:
			common.ApiError(c, err)
		}
		return
	}
	model.RecordLog(c.GetInt("id"), model.LogTypeManage, common.NewMessage("Deleted red packet record #{{id}}", map[string]any{"id": id}))
	common.ApiSuccess(c, nil)
}
