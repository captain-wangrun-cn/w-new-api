package controller

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestChannelInputContextCountsFullPromptWithoutChangingBilling(t *testing.T) {
	require.NoError(t, i18n.Init())
	gin.SetMode(gin.TestMode)
	previous := constant.CountToken
	constant.CountToken = false
	t.Cleanup(func() { constant.CountToken = previous })
	for _, tc := range []struct {
		name, body string
		format     types.RelayFormat
	}{
		{"cache marked messages and tools", `{"model":"gpt-4o","system":[{"type":"text","text":"cached system context","cache_control":{"type":"ephemeral"}}],"messages":[{"role":"user","content":[{"type":"text","text":"cached user context","cache_control":{"type":"ephemeral"}}]}],"tools":[{"name":"lookup","description":"cached tool","input_schema":{"type":"object"},"cache_control":{"type":"ephemeral"}}],"max_tokens":1000000}`, types.RelayFormatClaude},
		{"responses cache key and output limit", `{"model":"gpt-4o","input":"full input context","prompt_cache_key":"cache-key","max_output_tokens":1000000}`, types.RelayFormatOpenAIResponses},
		{"chat cache key and output limit", `{"model":"gpt-4o","messages":[{"role":"user","content":"full input context"}],"max_tokens":1000000}`, types.RelayFormatOpenAI},
		{"gemini full context", `{"contents":[{"role":"user","parts":[{"text":"full input context"}]}],"generationConfig":{"maxOutputTokens":1000000}}`, types.RelayFormatGemini},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
			common.SetContextKey(ctx, constant.ContextKeyOriginalModel, "gpt-4o")
			var request dto.Request
			switch tc.format {
			case types.RelayFormatClaude:
				request = &dto.ClaudeRequest{}
			case types.RelayFormatOpenAIResponses:
				request = &dto.OpenAIResponsesRequest{}
			case types.RelayFormatOpenAI:
				request = &dto.GeneralOpenAIRequest{}
			case types.RelayFormatGemini:
				request = &dto.GeminiChatRequest{}
			}
			require.NoError(t, common.UnmarshalJsonStr(tc.body, request))
			info := &relaycommon.RelayInfo{Request: request, RelayFormat: tc.format}
			tokens, err := service.CountRequestToken(ctx, request.GetTokenCountMeta(), info)
			require.NoError(t, err)
			require.Greater(t, tokens, 1)
			require.Less(t, tokens, 1000000, "output token limits are not input context")
			if tc.format == types.RelayFormatClaude {
				var uncached dto.ClaudeRequest
				require.NoError(t, common.UnmarshalJsonStr(strings.ReplaceAll(tc.body, `,"cache_control":{"type":"ephemeral"}`, ""), &uncached))
				uncachedTokens, err := service.CountRequestToken(ctx, uncached.GetTokenCountMeta(), info)
				require.NoError(t, err)
				assert.Equal(t, uncachedTokens, tokens, "cache marks never discount input context")
				var minimal dto.ClaudeRequest
				require.NoError(t, common.UnmarshalJsonStr(`{"messages":[{"role":"user","content":"cached user context"}]}`, &minimal))
				minimalTokens, err := service.CountRequestToken(ctx, minimal.GetTokenCountMeta(), info)
				require.NoError(t, err)
				assert.Greater(t, tokens, minimalTokens, "system and tool cache blocks count toward the limit")
			}
			common.SetContextKey(ctx, constant.ContextKeyPromptTokens, 77)
			for _, limit := range []int{0, tokens, tokens + 1, tokens - 1} {
				common.SetContextKey(ctx, constant.ContextKeyChannelSetting, dto.ChannelSettings{MaxInputTokens: limit})
				apiErr := service.ValidateChannelInputContext(ctx, info)
				if limit > 0 && limit < tokens {
					require.NotNil(t, apiErr)
					assert.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
					assert.Equal(t, types.ErrorCodeContextLengthExceeded, apiErr.GetErrorCode())
					assert.True(t, types.IsSkipRetryError(apiErr))
					assert.Contains(t, apiErr.Error(), fmt.Sprint(tokens))
					assert.Contains(t, apiErr.Error(), fmt.Sprint(limit))
				} else {
					require.Nil(t, apiErr)
				}
				assert.Equal(t, 77, common.GetContextKeyInt(ctx, constant.ContextKeyPromptTokens))
				assert.Zero(t, info.GetEstimatePromptTokens())
			}
		})
	}
}

func TestChannelInputContextRejectsUncountableHistoryOnlyWhenLimited(t *testing.T) {
	require.NoError(t, i18n.Init())
	gin.SetMode(gin.TestMode)
	for _, request := range []dto.Request{
		&dto.OpenAIResponsesRequest{PreviousResponseID: "resp_history"},
		&dto.OpenAIResponsesRequest{Conversation: []byte(`"conv_history"`)},
		&dto.OpenAIResponsesRequest{Prompt: []byte(`{"id":"pmpt_saved"}`)},
		&dto.GeminiChatRequest{CachedContent: "cachedContents/history"},
	} {
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		info := &relaycommon.RelayInfo{Request: request}
		common.SetContextKey(ctx, constant.ContextKeyChannelSetting, dto.ChannelSettings{})
		require.Nil(t, service.ValidateChannelInputContext(ctx, info))
		common.SetContextKey(ctx, constant.ContextKeyChannelSetting, dto.ChannelSettings{MaxInputTokens: 200000})
		apiErr := service.ValidateChannelInputContext(ctx, info)
		require.NotNil(t, apiErr)
		assert.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
		assert.True(t, types.IsSkipRetryError(apiErr))
	}
}

func TestRelayChannelInputContextRejectsBeforeUpstreamAndCharge(t *testing.T) {
	for _, tc := range []struct {
		name         string
		limit        int
		wantStatus   int
		wantAttempts int32
	}{
		{"unlimited still relays", 0, http.StatusOK, 1},
		{"small limit rejects even when counting disabled", 1, http.StatusBadRequest, 0},
		{"sufficient limit still relays", 200000, http.StatusOK, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fixture := newResponsesWSBillingTest(t, `tier("request", fixed(0.002))`, func(*websocket.Conn, *http.Request) {})
			settings := dto.ChannelSettings{ResponsesWebSocketEnabled: true, MaxInputTokens: tc.limit, RetryableErrorKeywords: "context", RetryableErrorMaxRetries: 5}
			fixture.channel.SetSetting(settings)
			require.NoError(t, model.DB.Model(fixture.channel).Update("setting", fixture.channel.Setting).Error)
			var attempts atomic.Int32
			fixture.httpUpstream = func(w http.ResponseWriter, _ *http.Request) {
				attempts.Add(1)
				w.Header().Set("Content-Type", "application/json")
				_, _ = io.WriteString(w, `{"id":"completed","status":"completed","usage":{"input_tokens":1000,"output_tokens":1,"total_tokens":1001}}`)
			}
			request, err := http.NewRequest(http.MethodPost, fixture.gatewayURL+"/v1/responses", strings.NewReader(`{"model":"ws-billing","input":"full cached input context","prompt_cache_key":"cache-key"}`))
			require.NoError(t, err)
			request.Header.Set("Authorization", "Bearer sk-"+fixture.token.Key)
			request.Header.Set("Content-Type", "application/json")
			request.Header.Set("Accept-Language", "en")
			response, err := http.DefaultClient.Do(request)
			require.NoError(t, err)
			body, err := io.ReadAll(response.Body)
			require.NoError(t, err)
			require.NoError(t, response.Body.Close())
			assert.Equal(t, tc.wantStatus, response.StatusCode, string(body))
			assert.Equal(t, tc.wantAttempts, attempts.Load())
			wantQuota := 2000
			if tc.wantStatus == http.StatusBadRequest {
				assert.Contains(t, string(body), "context_length_exceeded")
				assert.Contains(t, string(body), "including cached content")
				wantQuota = 3000
				assert.Equal(t, common.ChannelStatusEnabled, fixture.channel.Status)
			}
			assert.Eventually(t, func() bool {
				require.NoError(t, model.DB.First(fixture.token, fixture.token.Id).Error)
				return fixture.token.RemainQuota == wantQuota
			}, 3*time.Second, 10*time.Millisecond)
		})
	}
}

func TestResponsesWebSocketChannelInputContextRejectsBeforeUpstream(t *testing.T) {
	fixture := newResponsesWSBillingTest(t, `tier("request", fixed(0.002))`, func(*websocket.Conn, *http.Request) {})
	fixture.channel.SetSetting(dto.ChannelSettings{ResponsesWebSocketEnabled: true, MaxInputTokens: 1})
	require.NoError(t, model.DB.Model(fixture.channel).Update("setting", fixture.channel.Setting).Error)
	require.NoError(t, fixture.client.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.create","model":"ws-billing","input":"full cached input context"}`)))
	event := readResponsesWSTestEvent(t, fixture.client)
	assert.Equal(t, "error", event["type"])
	body, err := common.Marshal(event)
	require.NoError(t, err)
	assert.Contains(t, string(body), "context_length_exceeded")
	assert.Zero(t, fixture.connections.Load(), "a rejected prompt must not connect to upstream")
	require.NoError(t, model.DB.First(fixture.token, fixture.token.Id).Error)
	assert.Equal(t, 3000, fixture.token.RemainQuota)
}

func TestChannelInputContextSettingsDatabaseRoundTrip(t *testing.T) {
	for _, raw := range []string{`{"max_input_tokens":-1}`, `{"max_input_tokens":2147483648}`, `{"max_input_tokens":1.5}`} {
		settings := dto.ChannelSettings{}
		err := common.UnmarshalJsonStr(raw, &settings)
		if err == nil {
			err = settings.ValidateHTTPTransport()
		}
		require.Error(t, err)
	}
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(filepath.Join(t.TempDir(), "context.db"))
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN is not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN is not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
			table := db.Table("context_limit_channels").Session(&gorm.Session{})
			require.NoError(t, table.AutoMigrate(&model.Channel{}))
			t.Cleanup(func() { require.NoError(t, db.Migrator().DropTable("context_limit_channels")) })
			channel := &model.Channel{Name: "context-limit", Key: "fixture-only", Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled}
			channel.SetSetting(dto.ChannelSettings{Proxy: "http://localhost:8000", RetryableErrorMaxRetries: 3})
			require.NoError(t, table.Create(channel).Error)
			for _, limit := range []int{200000, 2147483647, 0} {
				settings := channel.GetSetting()
				settings.MaxInputTokens = limit
				channel.SetSetting(settings)
				require.NoError(t, channel.ValidateSettings())
				require.NoError(t, table.Model(channel).Update("setting", channel.Setting).Error)
				for range 2 {
					var loaded model.Channel
					require.NoError(t, table.First(&loaded, channel.Id).Error)
					assert.Equal(t, limit, loaded.GetSetting().MaxInputTokens)
					assert.Equal(t, "http://localhost:8000", loaded.GetSetting().Proxy)
					assert.Equal(t, 3, loaded.GetSetting().RetryableErrorMaxRetries)
				}
			}
			var version string
			query := "select version()"
			if dialect == "sqlite" {
				query = "select sqlite_version()"
			}
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("database: %s %s", dialect, version)
		})
	}
}
