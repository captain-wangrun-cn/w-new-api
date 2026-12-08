package controller

import (
	"context"
	"fmt"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// fundCostSyncHandler uses the system-task database lease to avoid duplicate
// scheduled writes across master nodes. It never modifies selling prices.
type fundCostSyncHandler struct{}

func (fundCostSyncHandler) Type() string  { return model.SystemTaskTypeFundCostSync }
func (fundCostSyncHandler) Enabled() bool { return operation_setting.GetFundCostSyncConfig().Enabled }
func (fundCostSyncHandler) Interval() time.Duration {
	return time.Duration(max(operation_setting.GetFundCostSyncConfig().IntervalMinutes, 5)) * time.Minute
}
func (fundCostSyncHandler) NewPayload() any { return nil }
func (fundCostSyncHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	cfg := operation_setting.GetFundCostSyncConfig()
	channels, err := model.GetChannelsByIds(cfg.ChannelIDs)
	if err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	upstreams := make([]dto.UpstreamDTO, 0)
	for _, ch := range channels {
		upstreams = append(upstreams, dto.UpstreamDTO{ID: ch.Id, Name: ch.Name, BaseURL: ch.GetBaseURL()})
	}
	var custom []operation_setting.FundCustomUpstream
	if err := common.Unmarshal([]byte(operation_setting.FundUpstreamCustom), &custom); err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	for _, u := range custom {
		upstreams = append(upstreams, dto.UpstreamDTO{Name: u.Name, BaseURL: u.BaseURL, Endpoint: u.Endpoint, Key: u.Key})
	}
	fetched, err := fetchUpstreamPricing(ctx, dto.UpstreamRequest{Upstreams: upstreams, Timeout: 20})
	if err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	sources := make([]model.FundUpstreamRatioData, 0, len(fetched))
	failures := make([]string, 0)
	for _, result := range fetched {
		if result.Err != "" {
			failures = append(failures, result.Name+": "+result.Err)
		} else {
			sources = append(sources, model.FundUpstreamRatioData{Name: result.Name, Data: result.Data})
		}
	}
	// Abort the complete scheduled update on partial failures: source precedence
	// must not silently change when the preferred source is unavailable.
	if len(failures) > 0 {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, map[string]any{"errors": failures}, fmt.Errorf("Upstream cost synchronization failed"))
		return
	}
	updated, kept, err := model.DeriveFundModelCostsFromUpstream(sources, true, nil)
	status := model.SystemTaskStatusSucceeded
	if err != nil {
		status = model.SystemTaskStatusFailed
	}
	finishSystemTaskHandler(task, runnerID, status, map[string]any{"updated": updated, "kept_manual": kept}, err)
}
