package service

import (
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

// DecideRelayRetry is the single retry decision for relay attempts. The reason
// is recorded in the request policy decision events of the log details.
func DecideRelayRetry(c *gin.Context, err *types.NewAPIError, retryTimes int) PolicyDecision {
	if err == nil {
		return PolicyDecision{Action: "stop", Reason: "request_completed", Source: "system"}
	}
	if c != nil && c.Request != nil && c.Request.Context().Err() != nil {
		return PolicyDecision{Action: "stop", Reason: "request_cancelled", Source: "system"}
	}
	if types.IsSkipRetryError(err) {
		return PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: "system"}
	}
	if c != nil && c.Writer != nil && c.Writer.Written() &&
		(c.Request == nil || !strings.EqualFold(c.Request.Header.Get("Upgrade"), "websocket")) {
		return PolicyDecision{Action: "stop", Reason: "response_already_started", Source: "system"}
	}
	// Keyword matches retain their channel-level retry policy, but never
	// override cancellation, non-retryable errors, or an active response.
	if err.StatusCode == http.StatusTooManyRequests && WasErrorRewrittenByChannelKeywords(c) {
		if retryTimes <= 0 {
			return PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}
		}
		return PolicyDecision{Action: "retry", Reason: "retryable_keyword_matched", Source: "channel_setting"}
	}
	if ShouldSkipRetryAfterChannelAffinityFailure(c) {
		source := RequestPolicy(c).SessionModeSource
		if source == "" {
			source = "session_rule"
		}
		return PolicyDecision{Action: "stop", Reason: "strict_session", Source: source}
	}
	if GetChannelConstraints(c).SuppressesRetry() {
		return PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}
	}
	if types.IsChannelError(err) {
		return PolicyDecision{Action: "retry", Reason: "channel_error", Source: "system"}
	}
	if retryTimes <= 0 {
		return PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}
	}
	code := err.StatusCode
	if code >= 200 && code < 300 {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if code < 100 || code > 599 {
		return PolicyDecision{Action: "retry", Reason: "unrecognized_status", Source: "system"}
	}
	if operation_setting.IsAlwaysSkipRetryCode(err.GetErrorCode()) || operation_setting.IsAlwaysSkipRetryStatusCode(code) {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if operation_setting.ShouldRetryByStatusCode(code) {
		return PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}
	}
	return PolicyDecision{Action: "stop", Reason: "status_not_retryable", Source: "global"}
}

func ShouldRetryRelayError(c *gin.Context, openaiErr *types.NewAPIError, retryTimes int) bool {
	return DecideRelayRetry(c, openaiErr, retryTimes).Action == "retry"
}

const ginKeyKeywordRewritten = "relay_keyword_rewritten_429"

// RewriteRetryableErrorByChannel rewrites an upstream error's status code to
// 429 when the error message matches one of the current channel's configured
// keywords (comma-separated, case-insensitive). Used when an upstream gateway
// masks 429 rate limits as other status codes so that retry logic kicks in.
func RewriteRetryableErrorByChannel(c *gin.Context, err *types.NewAPIError) *types.NewAPIError {
	if c == nil {
		return err
	}
	c.Set(ginKeyKeywordRewritten, false)
	if err == nil || types.IsSkipRetryError(err) ||
		(c.Request != nil && c.Request.Context().Err() != nil) ||
		(c.Writer != nil && c.Writer.Written()) ||
		(err.StatusCode >= 200 && err.StatusCode < 300) {
		return err
	}
	settings, _ := common.GetContextKeyType[dto.ChannelSettings](c, constant.ContextKeyChannelSetting)
	keywords := settings.RetryableErrorKeywords
	if keywords == "" {
		return err
	}
	msg := strings.ToLower(err.Error())
	for kw := range strings.SplitSeq(keywords, ",") {
		kw = strings.TrimSpace(strings.ToLower(kw))
		if kw != "" && strings.Contains(msg, kw) {
			rewritten := *err
			rewritten.StatusCode = http.StatusTooManyRequests
			c.Set(ginKeyKeywordRewritten, true)
			return &rewritten
		}
	}
	return err
}

// RelayRetryLimit selects the current failed channel's keyword retry budget.
// Non-matching failures always fall back to the global limit for this request.
func RelayRetryLimit(c *gin.Context, globalLimit int) int {
	if WasErrorRewrittenByChannelKeywords(c) {
		settings, _ := common.GetContextKeyType[dto.ChannelSettings](c, constant.ContextKeyChannelSetting)
		if settings.RetryableErrorMaxRetries > 0 {
			return min(settings.RetryableErrorMaxRetries, 100)
		}
	}
	return globalLimit
}

func WasErrorRewrittenByChannelKeywords(c *gin.Context) bool {
	if c == nil {
		return false
	}
	v, ok := c.Get(ginKeyKeywordRewritten)
	return ok && v == true
}

func ProcessChannelError(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) {
	if err == nil {
		return
	}
	upstreamURLs := common.UpstreamAddresses(c)
	logger.LogError(c, common.LogText("channel error (channel #%d, status code: %d): %s", channelError.ChannelId, err.StatusCode, common.LocalLogPreview(err.MaskSensitiveErrorWithStatusCode(upstreamURLs...))))
	if ShouldDisableChannel(err) && channelError.AutoBan {
		reason := err.MaskSensitiveErrorWithStatusCode(upstreamURLs...)
		gopool.Go(func() {
			DisableChannel(channelError, reason)
		})
	}

	if constant.ErrorLogEnabled && types.IsRecordErrorLog(err) {
		userId := c.GetInt("id")
		tokenName := c.GetString("token_name")
		modelName := c.GetString("original_model")
		tokenId := c.GetInt("token_id")
		userGroup := c.GetString("group")
		other := model.NewLogOther()
		if c.Request != nil && c.Request.URL != nil {
			other.SetPublic("request_path", c.Request.URL.Path)
		}
		other.SetPublic("error_type", err.GetErrorType())
		other.SetPublic("error_code", err.GetErrorCode())
		other.SetPublic("status_code", err.StatusCode)
		AppendRelayLogAdminInfo(c, relayInfo, other)
		AppendResponseModelLogInfo(relayInfo, other)
		AppendTaskPluginContextAuditInfo(c, other)
		startTime := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime)
		if startTime.IsZero() {
			startTime = time.Now()
		}
		useTimeSeconds := int(time.Since(startTime).Seconds())
		model.RecordErrorLog(c, userId, channelError.ChannelId, modelName, tokenName, err.MaskSensitiveErrorWithStatusCode(upstreamURLs...), tokenId, useTimeSeconds, common.GetContextKeyBool(c, constant.ContextKeyIsStream), userGroup, other)
	}
}
