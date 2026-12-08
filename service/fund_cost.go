package service

import (
	"encoding/json"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"maps"
	"strings"
)

// AppendFundExpressionCost records an evaluated procurement cost in root-only log
// metadata. Request headers and bodies are evaluated in memory, never persisted.
func AppendFundExpressionCost(ctx *gin.Context, info *relaycommon.RelayInfo, other *model.LogOther, usage *dto.Usage, isClaude bool) {
	if info == nil || other == nil {
		return
	}
	var cost model.FundModelCost
	if err := model.DB.Where("model_name = ?", info.GetBillingModelName()).First(&cost).Error; err != nil || cost.PriceType != model.FundModelPriceTypeExpr {
		return
	}
	request := billingexpr.RequestInput{Headers: info.RequestHeaders}
	if info.BillingRequestInput != nil {
		request = *info.BillingRequestInput
	}
	if len(request.Body) == 0 && ctx != nil && ctx.Request != nil && strings.HasPrefix(ctx.GetHeader("Content-Type"), "application/json") {
		storage, err := common.GetBodyStorage(ctx)
		if err != nil {
			other.SetRoot("fund_cost_error", "Cost expression request context is unavailable")
			return
		}
		request.Body, err = storage.Bytes()
		if err != nil {
			other.SetRoot("fund_cost_error", "Cost expression request context is unavailable")
			return
		}
	}
	if snap := info.TieredBillingSnapshot; snap != nil {
		request.Usage = snap.UsageFacts
	}
	tokens := billingexpr.TokenParams{}
	if usage != nil {
		tokens = BuildTieredTokenParams(usage, isClaude, billingexpr.UsedVars(cost.BillingExpr))
	}
	amount, err := model.EvaluateFundExpressionCost(cost, tokens, request)
	if err != nil {
		other.SetRoot("fund_cost_error", "Cost expression evaluation failed")
		return
	}
	other.SetRoot("fund_cost_cny", amount)
	other.SetRoot("fund_cost_recorded", 1)
}

// RecordFundTaskCost replaces the submission estimate with measured task usage
// on the original consume log, including zero-selling-delta outcomes.
func RecordFundTaskCost(task *model.Task, facts map[string]any) {
	if task == nil {
		return
	}
	var cost model.FundModelCost
	if err := model.DB.Where("model_name = ?", taskModelName(task)).First(&cost).Error; err != nil || cost.PriceType != model.FundModelPriceTypeExpr || cost.UsageSchema == "" {
		return
	}
	request := billingexpr.RequestInput{Usage: map[string]any{}}
	if bc := task.PrivateData.BillingContext; bc != nil && bc.TieredSnapshot != nil {
		maps.Copy(request.Usage, bc.TieredSnapshot.UsageFacts)
	}
	maps.Copy(request.Usage, facts)
	amount := 0.0
	if task.Status != model.TaskStatusFailure {
		var err error
		amount, err = model.EvaluateFundExpressionCost(cost, billingexpr.TokenParams{}, request)
		if err != nil {
			return
		}
	}
	encoded, err := common.Marshal(task.TaskID)
	if err != nil {
		return
	}
	var logs []model.Log
	if err := model.LOG_DB.Where("type = ? AND user_id = ? AND channel_id = ? AND model_name = ? AND other LIKE ?", model.LogTypeConsume, task.UserId, task.ChannelId, taskModelName(task), `%"task_id":`+string(encoded)+`%`).Find(&logs).Error; err != nil {
		return
	}
	for _, entry := range logs {
		var payload map[string]json.RawMessage
		if common.UnmarshalJsonStr(entry.Other, &payload) != nil || string(payload["task_id"]) != string(encoded) || payload["pre_consumed_quota"] != nil {
			continue
		}
		root := map[string]json.RawMessage{}
		if len(payload["root_info"]) > 0 && common.Unmarshal(payload["root_info"], &root) != nil {
			continue
		}
		amountJSON, err := common.Marshal(amount)
		if err != nil {
			return
		}
		root["fund_cost_cny"], root["fund_cost_recorded"], root["fund_cost_settled_cny"] = amountJSON, json.RawMessage("1"), amountJSON
		payload["root_info"], err = common.Marshal(root)
		if err != nil {
			return
		}
		updated, err := common.Marshal(payload)
		if err != nil {
			return
		}
		if err := model.LOG_DB.Model(&model.Log{}).Where("id = ? AND other = ?", entry.Id, entry.Other).Update("other", string(updated)).Error; err != nil {
			common.SysError(common.LogText("failed to record task procurement cost: %s", err.Error()))
		}
	}
}
