package controller

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestFundSyncReadsNewAPITaskExpressionsAndFailsWithoutWrites(t *testing.T) {
	expression := `u("resolution") == "1080p" ? tier("1080p", 1) : tier("other", 0)`
	schema := map[string]any{"resolution": map[string]any{"enum": []string{"1080p", "720p"}}, "seconds": map[string]any{"type": "number", "unit": "second"}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/denied" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		require.Equal(t, "/api/pricing", r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		encoded, err := common.Marshal(map[string]any{"success": true, "data": []map[string]any{{"model_name": "video", "quota_type": 0, "model_ratio": 37.5, "model_price": 0, "billing_mode": "tiered_expr", "billing_expr": expression, "billing_usage_schema": schema}}})
		require.NoError(t, err)
		_, _ = w.Write(encoded)
	}))
	defer server.Close()
	results, err := fetchUpstreamPricing(context.Background(), dto.UpstreamRequest{Upstreams: []dto.UpstreamDTO{{Name: "newapi", BaseURL: server.URL, Endpoint: "/api/pricing"}}, Timeout: 5})
	require.NoError(t, err)
	require.Len(t, results, 1)
	assert.Empty(t, results[0].Err)
	assert.Equal(t, expression, valueMap(results[0].Data["billing_expr"])["video"])
	assert.NotContains(t, valueMap(results[0].Data["model_price"]), "video")
	assert.Contains(t, valueMap(results[0].Data["billing_usage_schema"]), "video")
}

// fundPreviewContext runs PreviewFundModelCosts with a JSON body and returns the
// decoded candidate cost rows.
func fundPreviewContext(t *testing.T, body string) []model.FundModelCost {
	t.Helper()
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/fund/model_cost/preview", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	PreviewFundModelCosts(c)
	var response struct {
		Success bool                  `json:"success"`
		Message string                `json:"message"`
		Data    []model.FundModelCost `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success, response.Message)
	return response.Data
}

func TestFundPreviewModelCostsWithInlineMappings(t *testing.T) {
	previousMappings, previousUnit := operation_setting.FundUpstreamModelMappings, operation_setting.FundCostUnitPrice
	t.Cleanup(func() {
		operation_setting.FundUpstreamModelMappings, operation_setting.FundCostUnitPrice = previousMappings, previousUnit
	})
	operation_setting.FundUpstreamModelMappings = `{"setting-local": "alpha"}`
	operation_setting.FundCostUnitPrice = 2

	upstreams := `"upstreams":[{"name":"newapi","data":{"model_ratio":{"alpha":1.0,"beta":2.0},"completion_ratio":{"alpha":2.0,"beta":2.0}}}]`

	// Omitted model_mappings: the persisted setting mapping applies.
	preview := fundPreviewContext(t, `{`+upstreams+`}`)
	require.Len(t, preview, 2)
	assert.Contains(t, []string{preview[0].ModelName, preview[1].ModelName}, "setting-local")

	// Empty map supplied: dialog sent a complete mapping, so the persisted
	// setting mapping no longer applies and unmapped names stay original.
	preview = fundPreviewContext(t, `{`+upstreams+`,"model_mappings":{}}`)
	require.Len(t, preview, 2)
	assert.Contains(t, []string{preview[0].ModelName, preview[1].ModelName}, "alpha")

	// Complete merged mapping: exactly this map is used.
	preview = fundPreviewContext(t, `{`+upstreams+`,"model_mappings":{"inline-local":"beta"}}`)
	require.Len(t, preview, 2)
	assert.Contains(t, []string{preview[0].ModelName, preview[1].ModelName}, "inline-local")
	assert.Equal(t, `{"setting-local": "alpha"}`, operation_setting.FundUpstreamModelMappings, "inline mappings must not persist")
}

func TestFundCostScheduledFailurePreservesSavedCosts(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	oldDB := model.DB
	oldCustom, oldSync, oldConversions, oldUnit := operation_setting.FundUpstreamCustom, operation_setting.FundCostSync, operation_setting.FundUpstreamConversions, operation_setting.FundCostUnitPrice
	model.DB = db
	t.Cleanup(func() {
		model.DB = oldDB
		operation_setting.FundUpstreamCustom, operation_setting.FundCostSync, operation_setting.FundUpstreamConversions, operation_setting.FundCostUnitPrice = oldCustom, oldSync, oldConversions, oldUnit
	})
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.FundModelCost{}, &model.SystemTask{}, &model.SystemTaskLock{}))
	saved := &model.FundModelCost{ModelName: "safe-cost", PriceType: "token", InputCost: 9, Source: "upstream"}
	require.NoError(t, model.CreateFundModelCost(saved))
	for _, response := range []string{`{"success":false}`, `{"success":false,"message":"unavailable"}`} {
		t.Run(response, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if r.URL.Path == "/failed" {
					_, _ = w.Write([]byte(response))
					return
				}
				_, _ = w.Write([]byte(`{"success":true,"data":{"model_ratio":{"safe-cost":1}}}`))
			}))
			defer server.Close()
			encoded, err := common.Marshal([]operation_setting.FundCustomUpstream{{Name: "ok", BaseURL: server.URL, Endpoint: "/ok"}, {Name: "failed", BaseURL: server.URL, Endpoint: "/failed"}})
			require.NoError(t, err)
			operation_setting.FundUpstreamCustom, operation_setting.FundCostSync, operation_setting.FundUpstreamConversions, operation_setting.FundCostUnitPrice = string(encoded), `{"enabled":true,"interval_minutes":60,"channel_ids":[]}`, "{}", 2
			task, err := model.CreateSystemTask(model.SystemTaskTypeFundCostSync, nil, nil)
			require.NoError(t, err)
			claimed, ok, err := model.ClaimSystemTask(task.ID, task.Type, "fund-test", common.GetTimestamp()+60)
			require.NoError(t, err)
			require.True(t, ok)
			fundCostSyncHandler{}.Run(context.Background(), claimed, "fund-test")
			var finished model.SystemTask
			require.NoError(t, db.First(&finished, task.ID).Error)
			assert.Equal(t, model.SystemTaskStatusFailed, finished.Status)
			var after model.FundModelCost
			require.NoError(t, db.First(&after, saved.Id).Error)
			assert.Equal(t, 9.0, after.InputCost)
		})
	}
}

func TestPricingSyncExpressionPriority(t *testing.T) {
	expression := `tier("base", p * 2 + c * 8 + cr * 0)`
	cases := []struct {
		name       string
		local      map[string]any
		source     map[string]any
		wantFields []string
	}{
		{"equal expressions suppress stale ratios", map[string]any{"billing_mode": map[string]string{"m": "tiered_expr"}, "billing_expr": map[string]string{"m": expression}}, map[string]any{"billing_mode": map[string]string{"m": "tiered_expr"}, "billing_expr": map[string]string{"m": expression}, "model_ratio": map[string]float64{"m": 3}, "model_price": map[string]float64{"m": 2}}, nil},
		{"local expression excludes legacy-only source", map[string]any{"billing_mode": map[string]string{"m": "tiered_expr"}, "billing_expr": map[string]string{"m": expression}}, map[string]any{"model_ratio": map[string]float64{"m": 3}, "completion_ratio": map[string]float64{"m": 2}}, nil},
		{"expression imports without legacy conflicts", map[string]any{"model_ratio": map[string]float64{"m": 1}}, map[string]any{"billing_mode": map[string]string{"m": "tiered_expr"}, "billing_expr": map[string]string{"m": expression}, "model_ratio": map[string]float64{"m": 3}, "model_price": map[string]float64{"m": 2}}, []string{"billing_mode", "billing_expr"}},
		{"inactive expression follows explicit ratio mode", map[string]any{"model_ratio": map[string]float64{"m": 1}}, map[string]any{"billing_mode": map[string]string{"m": "ratio"}, "billing_expr": map[string]string{"m": expression}, "model_ratio": map[string]float64{"m": 3}}, []string{"model_ratio"}},
		{"empty active expression never imports a false free price", map[string]any{}, map[string]any{"billing_mode": map[string]string{"m": "tiered_expr"}, "billing_expr": map[string]string{"m": " "}, "model_ratio": map[string]float64{"m": 0}}, nil},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			diff := buildDifferences(tt.local, []struct {
				name string
				data map[string]any
			}{{"source", tt.source}})
			fields := make([]string, 0, len(diff["m"]))
			for field := range diff["m"] {
				fields = append(fields, field)
			}
			assert.ElementsMatch(t, tt.wantFields, fields)
		})
	}
}

func TestRatioConfigExportsEffectiveExpressions(t *testing.T) {
	before := config.GlobalConfig.ExportAllConfigs()
	expose := ratio_setting.IsExposeRatioEnabled()
	t.Cleanup(func() {
		config.UpdateConfigFromMap(config.GlobalConfig.Get("billing_setting"), map[string]string{"billing_mode": before["billing_setting.billing_mode"], "billing_expr": before["billing_setting.billing_expr"]})
		ratio_setting.SetExposeRatioEnabled(expose)
	})
	config.UpdateConfigFromMap(config.GlobalConfig.Get("billing_setting"), map[string]string{"billing_mode": `{"sync-export":"tiered_expr"}`, "billing_expr": `{"sync-export":"tier(\"base\", p * 2)"}`})
	ratio_setting.SetExposeRatioEnabled(true)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/ratio_config", nil)
	GetRatioConfig(c)
	var response struct {
		Success bool
		Data    map[string]any
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	assert.Equal(t, billing_setting.BillingModeTieredExpr, valueMap(response.Data["billing_mode"])["sync-export"])
	assert.Equal(t, `tier("base", p * 2)`, valueMap(response.Data["billing_expr"])["sync-export"])
}

func TestPricingSyncCompleteSourcesAndArrayFormats(t *testing.T) {
	before := config.GlobalConfig.ExportAllConfigs()
	oldRatios, oldCompletion := ratio_setting.ModelRatio2JSONString(), ratio_setting.CompletionRatio2JSONString()
	t.Cleanup(func() {
		config.UpdateConfigFromMap(config.GlobalConfig.Get("billing_setting"), map[string]string{"billing_mode": before["billing_setting.billing_mode"], "billing_expr": before["billing_setting.billing_expr"]})
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(oldRatios))
		require.NoError(t, ratio_setting.UpdateCompletionRatioByJSONString(oldCompletion))
	})
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"sync-token":1}`))
	require.NoError(t, ratio_setting.UpdateCompletionRatioByJSONString(`{"sync-token":2}`))
	expression := `len <= 200000 ? tier("short", p * 2 + c * 8 + cr * 0) : tier("long", p * 4 + c * 12)`
	expressions, err := common.Marshal(map[string]string{"sync-already": expression})
	require.NoError(t, err)
	config.UpdateConfigFromMap(config.GlobalConfig.Get("billing_setting"), map[string]string{"billing_mode": `{"sync-already":"tiered_expr"}`, "billing_expr": string(expressions)})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var data any
		if r.URL.Path == "/ratio_config" {
			data = map[string]any{
				"billing_mode":     map[string]string{"sync-already": "tiered_expr", "sync-expression": "tiered_expr"},
				"billing_expr":     map[string]string{"sync-already": expression, "sync-expression": expression},
				"model_ratio":      map[string]float64{"sync-already": 9, "sync-expression": 9, "sync-token": 1},
				"model_price":      map[string]float64{"sync-expression": 4},
				"completion_ratio": map[string]float64{"sync-token": 4},
				"cache_ratio":      map[string]float64{"sync-token": 0},
			}
		} else {
			data = []map[string]any{
				{"model_name": "sync-already", "model_ratio": 5, "completion_ratio": 3},
				{"model_name": "sync-expression", "model_ratio": 2, "model_price": 1},
				{"model_name": "sync-array-expression", "billing_mode": "tiered_expr", "billing_expr": expression, "quota_type": 1, "model_price": 0},
				{"model_name": "sync-unpriced"},
				{"model_name": "sync-invalid-expression", "billing_mode": "tiered_expr", "billing_expr": "", "model_ratio": 0},
				{"model_name": "sync-free", "model_ratio": 0, "completion_ratio": 0},
			}
		}
		encoded, err := common.Marshal(map[string]any{"success": true, "data": data})
		require.NoError(t, err)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(encoded)
	}))
	defer server.Close()
	var response struct {
		Success bool
		Data    struct {
			Differences map[string]map[string]dto.DifferenceItem
			Prices      map[string]struct {
				Current   map[string]any
				Upstreams map[string]map[string]any
			}
			TestResults []dto.TestResult `json:"test_results"`
		}
	}
	body := map[string]any{"upstreams": []map[string]any{
		{"id": 1, "name": "Expressions", "base_url": server.URL, "endpoint": "/ratio_config"},
		{"id": 2, "name": "Legacy", "base_url": server.URL, "endpoint": "/pricing"},
	}}
	recorder := modelManagementRequest(t, FetchUpstreamRatios, http.MethodPost, "/api/channel/fetch_upstream_ratios", body, &response)
	require.True(t, response.Success, recorder.Body.String())
	require.Len(t, response.Data.TestResults, 2)
	for _, result := range response.Data.TestResults {
		require.Equal(t, "success", result.Status, result.Error)
	}
	assert.NotContains(t, response.Data.Differences, "sync-already")
	assert.NotContains(t, response.Data.Differences, "sync-unpriced")
	assert.NotContains(t, response.Data.Differences, "sync-invalid-expression")
	assert.Equal(t, map[string]any{"billing_mode": "tiered_expr", "billing_expr": expression}, response.Data.Prices["sync-expression"].Upstreams["Expressions(1)"])
	assert.NotContains(t, response.Data.Prices["sync-expression"].Upstreams, "Legacy(2)")
	assert.Equal(t, map[string]any{"billing_mode": "tiered_expr", "billing_expr": expression}, response.Data.Prices["sync-array-expression"].Upstreams["Legacy(2)"])
	assert.Equal(t, float64(1), response.Data.Prices["sync-token"].Upstreams["Expressions(1)"]["model_ratio"], "unchanged base prices are included for a complete price preview")
	assert.Equal(t, float64(4), response.Data.Prices["sync-token"].Upstreams["Expressions(1)"]["completion_ratio"])
	assert.Equal(t, float64(0), response.Data.Prices["sync-token"].Upstreams["Expressions(1)"]["cache_ratio"])
	assert.Equal(t, float64(0), response.Data.Prices["sync-free"].Upstreams["Legacy(2)"]["model_ratio"])
}

func TestFetchUpstreamPricingCredentialHandling(t *testing.T) {
	seen := struct {
		mu    sync.Mutex
		value string
	}{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen.mu.Lock()
		seen.value = r.Header.Get("Authorization")
		seen.mu.Unlock()
		if seen.value != "Bearer nap_good" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"success":true,"data":{"model_ratio":{"m":1}}}`))
	}))
	defer server.Close()

	oldCustom := operation_setting.FundUpstreamCustom
	operation_setting.FundUpstreamCustom = `[]`
	t.Cleanup(func() { operation_setting.FundUpstreamCustom = oldCustom })

	t.Run("explicit dashboard token is sent verbatim", func(t *testing.T) {
		results, err := fetchUpstreamPricing(context.Background(), dto.UpstreamRequest{Upstreams: []dto.UpstreamDTO{
			{Name: "tok", BaseURL: server.URL, Endpoint: "/api/pricing", Key: "nap_good"},
			{Name: "spaces", BaseURL: server.URL, Endpoint: "/api/pricing", Key: "  nap_good  "},
			{Name: "prefixed", BaseURL: server.URL, Endpoint: "/api/pricing", Key: "Bearer nap_good"},
		}, Timeout: 5})
		require.NoError(t, err)
		for _, result := range results {
			assert.Empty(t, result.Err, result.Name)
		}
	})

	t.Run("saved channel PAT beats provider key", func(t *testing.T) {
		oldCredentials := operation_setting.FundChannelCredentials
		operation_setting.FundChannelCredentials = `{"7":"nap_good"}`
		t.Cleanup(func() { operation_setting.FundChannelCredentials = oldCredentials })
		results, err := fetchUpstreamPricing(context.Background(), dto.UpstreamRequest{Upstreams: []dto.UpstreamDTO{
			{ID: 7, Name: "channel", BaseURL: server.URL, Endpoint: "/api/pricing"},
		}, Timeout: 5})
		require.NoError(t, err)
		require.Len(t, results, 1)
		assert.Empty(t, results[0].Err)
		seen.mu.Lock()
		assert.Equal(t, "Bearer nap_good", seen.value)
		seen.mu.Unlock()
	})

	t.Run("saved custom upstream key is restored server-side without plaintext round trip", func(t *testing.T) {
		encoded, err := common.Marshal([]operation_setting.FundCustomUpstream{
			{Name: "saved", BaseURL: server.URL, Endpoint: "/api/pricing", Key: "nap_good"},
		})
		require.NoError(t, err)
		operation_setting.FundUpstreamCustom = string(encoded)
		results, err := fetchUpstreamPricing(context.Background(), dto.UpstreamRequest{Upstreams: []dto.UpstreamDTO{
			{Name: "saved", BaseURL: server.URL, Endpoint: "/api/pricing"},
		}, Timeout: 5})
		require.NoError(t, err)
		require.Len(t, results, 1)
		assert.Empty(t, results[0].Err)
	})

	t.Run("newline separated keys are rejected before dialing", func(t *testing.T) {
		results, err := fetchUpstreamPricing(context.Background(), dto.UpstreamRequest{Upstreams: []dto.UpstreamDTO{
			{Name: "blob", BaseURL: server.URL, Endpoint: "/api/pricing", Key: "k1\nk2"},
		}, Timeout: 5})
		require.NoError(t, err)
		require.Len(t, results, 1)
		assert.NotEmpty(t, results[0].Err)
		assert.NotContains(t, results[0].Err, "k1")
	})

	t.Run("upstream 401 yields an actionable message without echoing credentials", func(t *testing.T) {
		results, err := fetchUpstreamPricing(context.Background(), dto.UpstreamRequest{Upstreams: []dto.UpstreamDTO{
			{Name: "bad", BaseURL: server.URL, Endpoint: "/api/pricing", Key: "sk-relay-key-should-not-appear"},
		}, Timeout: 5})
		require.NoError(t, err)
		require.Len(t, results, 1)
		assert.Contains(t, results[0].Err, "401")
		assert.Contains(t, results[0].Err, "nap_")
		assert.NotContains(t, results[0].Err, "sk-relay-key-should-not-appear")
	})
}

func TestNormalizeSyncCredential(t *testing.T) {
	assert.Equal(t, "nap_abc", normalizeSyncCredential("nap_abc"))
	assert.Equal(t, "nap_abc", normalizeSyncCredential("  nap_abc  "))
	assert.Equal(t, "nap_abc", normalizeSyncCredential("Bearer nap_abc"))
	assert.Equal(t, "NAP_abc", normalizeSyncCredential("bearer NAP_abc"))
	assert.Empty(t, normalizeSyncCredential(""))
	assert.Empty(t, normalizeSyncCredential("Bearer  "))
	assert.Empty(t, normalizeSyncCredential("k1\nk2"))
	assert.Equal(t, "x", normalizeSyncCredential("Bearer Bearer x"))
}

func TestGetFundConfigMasksCustomUpstreamKeys(t *testing.T) {
	oldCustom := operation_setting.FundUpstreamCustom
	encoded, err := common.Marshal([]operation_setting.FundCustomUpstream{
		{Name: "kept", BaseURL: "https://u.example", Endpoint: "/api/pricing", Key: "nap_secret"},
		{Name: "plain", BaseURL: "https://p.example", Endpoint: "/api/pricing"},
	})
	require.NoError(t, err)
	operation_setting.FundUpstreamCustom = string(encoded)
	t.Cleanup(func() { operation_setting.FundUpstreamCustom = oldCustom })

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/fund/config", nil)
	GetFundConfig(c)
	require.Equal(t, http.StatusOK, recorder.Code)
	body := recorder.Body.String()
	assert.Contains(t, body, `"key_configured":true`)
	assert.NotContains(t, body, "nap_secret")
	assert.Contains(t, body, `"name":"plain"`)

	var stored []operation_setting.FundCustomUpstream
	require.NoError(t, common.Unmarshal([]byte(operation_setting.FundUpstreamCustom), &stored))

	// 省略 key 保留已存凭证；clear_key 删除；key_configured/clear_key 不持久化。
	list := applyFundCustomUpstreamKeyPolicy(stored, []operation_setting.FundCustomUpstream{
		{Name: "kept", BaseURL: "https://u.example", Endpoint: "/api/pricing"},
		{Name: "kept", BaseURL: "https://u.example", Endpoint: "/api/pricing", ClearKey: true},
		{Name: "new", BaseURL: "https://n.example", Endpoint: "/api/pricing", Key: "  nap_new  "},
	})
	require.Len(t, list, 3)
	assert.Equal(t, "nap_secret", list[0].Key)
	assert.Empty(t, list[1].Key)
	assert.Equal(t, "nap_new", list[2].Key)
	assert.False(t, list[0].KeyConfigured)
	assert.False(t, list[0].ClearKey)

	audit := redactFundConfigAudit(map[string]string{"FundUpstreamCustom": string(encoded)})
	assert.NotContains(t, audit["FundUpstreamCustom"], "nap_secret")
	assert.Contains(t, audit["FundUpstreamCustom"], `"key_configured":true`)
}
