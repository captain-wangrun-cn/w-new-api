package service

import (
	"context"
	"encoding/base64"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// mustJSON marshals a test fixture value or fails the test process on error.
func mustJSON(value any) []byte {
	data, err := common.Marshal(value)
	if err != nil {
		panic(err)
	}
	return data
}

// resetUpstreamQuotaFixture installs a clean global quota cache bound to the
// given env values and restores the previous state on cleanup.
func resetUpstreamQuotaFixture(t *testing.T, baseURL, keyFile string, refreshSeconds int) *upstreamQuotaCache {
	t.Helper()
	t.Setenv("CPA_QUOTA_BASE_URL", baseURL)
	t.Setenv("CPA_QUOTA_KEY_FILE", keyFile)
	t.Setenv("CPA_QUOTA_REFRESH_SECONDS", fmt.Sprint(refreshSeconds))
	upstreamQuotaState.Lock()
	previous := upstreamQuotaState.cache
	upstreamQuotaState.cache = &upstreamQuotaCache{
		baseURL: baseURL, keyFile: keyFile, interval: time.Duration(refreshSeconds) * time.Second,
		client:  &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		samples: make(map[string]quotaSample),
	}
	cache := upstreamQuotaState.cache
	upstreamQuotaState.Unlock()
	t.Cleanup(func() {
		upstreamQuotaState.Lock()
		upstreamQuotaState.cache = previous
		upstreamQuotaState.Unlock()
	})
	return cache
}

// writeQuotaKeyFixture stores a single-line CPA key file.
func writeQuotaKeyFixture(t *testing.T, key string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "cpa.key")
	require.NoError(t, os.WriteFile(path, []byte(key), 0o600))
	return path
}

// quotaServerFixture answers the credentials list and per-account api-call
// requests the quota refresh issues. Requests are counted so callers can
// assert how often the upstream was contacted.
type quotaServerFixture struct {
	server      *httptest.Server
	credCalls   atomic.Int64
	apiCalls    atomic.Int64
	apiRequests chan *http.Request
}

// newQuotaServerFixture serves `files` for the credentials endpoint and a
// quota body shaped per account. The handler records calls for assertions.
func newQuotaServerFixture(t *testing.T, files []map[string]any, apiBody map[string]string) *quotaServerFixture {
	t.Helper()
	fixture := &quotaServerFixture{apiRequests: make(chan *http.Request, 64)}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v8/management/credentials":
			fixture.credCalls.Add(1)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(mustJSON(map[string]any{"files": files}))
		case "/v8/management/requests/api-call":
			fixture.apiCalls.Add(1)
			var payload struct {
				AuthIndex string            `json:"authIndex"`
				Header    map[string]string `json:"header"`
			}
			require.NoError(t, common.DecodeJson(r.Body, &payload))
			// Route by auth index so one server can serve mixed providers.
			_, _ = w.Write(mustJSON(map[string]any{
				"status_code": http.StatusOK,
				"body":        apiBody[payload.AuthIndex],
			}))
			select {
			case fixture.apiRequests <- r:
			default:
			}
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	fixture.server = server
	return fixture
}

func TestUpstreamQuotaConsoleKeyOverridesDeletedFileAndRotationRefreshes(t *testing.T) {
	t.Setenv("SESSION_SECRET", "persistent-test-secret")
	cs := console_setting.GetConsoleSetting()
	previous := *cs
	t.Cleanup(func() { *cs = previous })
	var calls atomic.Int64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Authorization") == "Bearer first-key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		assert.Equal(t, "Bearer rotated-key", r.Header.Get("Authorization"))
		_, _ = w.Write([]byte(`{"files":[]}`))
	}))
	defer server.Close()
	resetUpstreamQuotaFixture(t, server.URL, t.TempDir(), 300)
	cs.UpstreamQuotaBaseURL = server.URL
	cs.UpstreamQuotaRefreshSeconds = 60
	for i, key := range []string{"first-key", "rotated-key"} {
		encrypted, err := console_setting.NormalizeUpstreamQuotaConnection("console_setting.upstream_quota_api_key", key)
		require.NoError(t, err)
		assert.NotContains(t, encrypted, key)
		cs.UpstreamQuotaAPIKey = encrypted
		decoded, err := console_setting.DecryptUpstreamQuotaKey(encrypted)
		require.NoError(t, err)
		assert.Equal(t, key, decoded)
		snapshot, err := GetUpstreamQuota(context.Background())
		require.NoError(t, err)
		if i == 0 {
			assert.Equal(t, quotaAuthFailed, snapshot.Error)
		} else {
			assert.Empty(t, snapshot.Error)
			assert.False(t, snapshot.Stale)
		}
	}
	assert.EqualValues(t, 2, calls.Load())
	_, err := console_setting.DecryptUpstreamQuotaKey("v1:invalid")
	assert.Error(t, err)
	originalSecret := common.CryptoSecret
	common.CryptoSecret = "wrong-server-secret"
	_, err = console_setting.DecryptUpstreamQuotaKey(cs.UpstreamQuotaAPIKey)
	common.CryptoSecret = originalSecret
	assert.Error(t, err)
}

func TestUpstreamQuotaConsoleConnectionRejectsUnsafeValues(t *testing.T) {
	for _, tc := range []struct{ key, value string }{
		{"base_url", "http://user:password@example.com"},
		{"base_url", "https://example.com/api"},
		{"base_url", "https://example.com?"},
		{"base_url", "file:///tmp/key"},
		{"refresh_seconds", "59"},
		{"refresh_seconds", "3601"},
		{"refresh_seconds", "60.5"},
		{"api_key", ""},
		{"api_key", "key\nother"},
		{"api_key", strings.Repeat("x", 4097)},
	} {
		_, err := console_setting.NormalizeUpstreamQuotaConnection("console_setting.upstream_quota_"+tc.key, tc.value)
		assert.Error(t, err)
	}
	t.Setenv("SESSION_SECRET", "")
	t.Setenv("CRYPTO_SECRET", "")
	_, err := console_setting.NormalizeUpstreamQuotaConnection("console_setting.upstream_quota_api_key", "key")
	assert.Error(t, err)
}

func TestUpstreamQuotaDisabledReturnsEmptySnapshot(t *testing.T) {
	t.Setenv("CPA_QUOTA_BASE_URL", "")
	t.Setenv("CPA_QUOTA_KEY_FILE", "")
	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	assert.False(t, snapshot.Enabled)
	assert.Empty(t, snapshot.Providers)
	assert.False(t, snapshot.Stale)
}

func TestUpstreamQuotaAggregatesProvidersAndWindows(t *testing.T) {
	// Two codex accounts on the same window plus one unsupported account.
	files := []map[string]any{
		{
			"name": "codex-a", "provider": "Codex",
			"auth_index": "codex-a", "chatgpt_account_id": "acct-a",
			"metadata": map[string]any{"chatgpt_account_id": "acct-a"},
		},
		{
			"name": "codex-b", "type": "codex",
			"authIndex": "codex-b", "chatgpt_account_id": "acct-b",
		},
		{"name": "legacy", "provider": "Scrapers", "auth_index": "legacy"},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"codex-a": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":20,"limit_window_seconds":18000,"reset_after_seconds":3600},"secondary_window":{"used_percent":100}}}`,
		"codex-b": `{"plan_type":"pro","rate_limit":{"primary_window":{"used_percent":10,"limit_window_seconds":18000,"reset_after_seconds":3600}}}`,
		"legacy":  `{"rate_limit":{"primary_window":{"used_percent":50,"limit_window_seconds":18000}}}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	assert.True(t, snapshot.Enabled)
	assert.False(t, snapshot.Stale)
	assert.Empty(t, snapshot.Error)
	require.Len(t, snapshot.Providers, 2)

	byName := map[string]UpstreamQuotaProvider{}
	for _, provider := range snapshot.Providers {
		byName[provider.Provider] = provider
	}

	codex := byName["codex"]
	assert.Equal(t, "Codex", codex.Label)
	assert.Equal(t, 2, codex.AccountCount)
	assert.Equal(t, 2, codex.QueriedCount)
	assert.Equal(t, 0, codex.FailedCount)
	// Different plans keep separate windows; identical windows would merge.
	require.Len(t, codex.Windows, 3)
	plus5h := codex.Windows[0]
	assert.Equal(t, "plus:18000", plus5h.Key)
	assert.Equal(t, 1, plus5h.AccountCount)
	assert.InDelta(t, 80.0, plus5h.RemainingMin, 0.001)
	assert.Equal(t, 0, plus5h.AvailableCount)
	// A fully consumed window is recorded with zero availability.
	assert.Equal(t, "plus:604800", codex.Windows[1].Key)
	assert.Equal(t, 0, codex.Windows[1].AvailableCount)

	// Unknown provider kinds fold into the unsupported "other" bucket.
	other := byName["other"]
	assert.True(t, other.Unsupported)
	assert.Equal(t, 1, other.AccountCount)
	assert.Empty(t, other.Windows)
}

func TestUpstreamQuotaSkipsDisabledAccountsAndKeepsSnapshot(t *testing.T) {
	files := []map[string]any{
		{"name": "off", "provider": "codex", "auth_index": "off", "disabled": true},
	}
	server := newQuotaServerFixture(t, files, map[string]string{})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	assert.True(t, snapshot.Enabled)
	assert.Empty(t, snapshot.Providers)
	assert.Equal(t, int64(1), server.credCalls.Load())
	assert.Equal(t, int64(0), server.apiCalls.Load())
}

func TestUpstreamQuotaCodexCrossWindowConstraintClearsAvailability(t *testing.T) {
	// One account exhausts its primary window, so every window for the
	// account reports zero available accounts even though the weekly
	// window still has headroom.
	files := []map[string]any{
		{"name": "a", "provider": "codex", "auth_index": "a", "chatgpt_account_id": "acct"},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"a": `{"plan_type":"pro","rate_limit":{"primary_window":{"used_percent":100,"limit_window_seconds":18000},"secondary_window":{"used_percent":10,"limit_window_seconds":604800}}}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	codex := snapshot.Providers[0]
	require.Len(t, codex.Windows, 2)
	for _, window := range codex.Windows {
		assert.Equal(t, 0, window.AvailableCount, "window %s", window.Key)
	}
}

func TestUpstreamQuotaAntigravityGroupsAndDuplicateBuckets(t *testing.T) {
	files := []map[string]any{
		{
			"name": "ag", "provider": "antigravity", "auth_index": "ag",
			"metadata": map[string]any{"project_id": "proj-1"},
		},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"ag": `{"groups":[
			{"displayName":"gemini-3-pro","buckets":[
				{"remainingFraction":0.4,"window":"5h","resetTime":"2099-01-01T00:00:00Z"},
				{"remainingFraction":0.1,"window":"5h"},
				{"remainingFraction":0.9,"window":"1d","resetTime":"2099-01-01T00:00:00Z"}]},
			{"displayName":"claude-opus","buckets":[{"remainingFraction":1,"window":"daily_limit"}]},
			{"displayName":"Gemini 4 Argon","buckets":[{"remainingFraction":0.56,"window":"weekly"}]}]}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	provider := snapshot.Providers[0]
	assert.Equal(t, "Antigravity", provider.Label)
	assert.False(t, provider.Unsupported)
	require.Len(t, provider.Windows, 4)

	byKey := map[string]UpstreamQuotaWindow{}
	for _, window := range provider.Windows {
		byKey[window.Key] = window
	}
	fiveHour := byKey["Gemini:18000"]
	require.NotNil(t, fiveHour)
	// Duplicate 5h buckets collapse into one sample at the minimum.
	assert.Equal(t, 1, fiveHour.AccountCount)
	assert.InDelta(t, 10.0, fiveHour.RemainingMin, 0.001)
	assert.InDelta(t, 10.0, fiveHour.RemainingMax, 0.001)
	daily := byKey["Gemini:86400"]
	require.NotNil(t, daily)
	assert.Equal(t, 1, daily.AvailableCount)
	claude := byKey["Claude / GPT:86400"]
	require.NotNil(t, claude)
	assert.InDelta(t, 100.0, claude.RemainingMin, 0.001)
	argon, exists := byKey["Gemini 4 Argon:604800"]
	require.True(t, exists, "Argon must remain a separate model pool")
	assert.InDelta(t, 56.0, argon.RemainingMin, 0.001)
}

func TestUpstreamQuotaMissingMetadataFallsBackToCredentialDownload(t *testing.T) {
	for _, kind := range []string{"antigravity", "codex"} {
		t.Run(kind, func(t *testing.T) {
			mux := http.NewServeMux()
			mux.HandleFunc("/v8/management/credentials", func(w http.ResponseWriter, r *http.Request) {
				_, _ = w.Write(mustJSON(map[string]any{"files": []map[string]any{
					{"name": "missing-meta.json", "provider": kind, "auth_index": "account"},
				}}))
			})
			mux.HandleFunc("/v8/management/credentials/download", func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, "missing-meta.json", r.URL.Query().Get("name"))
				_, _ = w.Write(mustJSON(map[string]any{
					"installed":          map[string]any{"project_id": "proj-from-file"},
					"chatgpt_account_id": "acct-from-file",
				}))
			})
			mux.HandleFunc("/v8/management/requests/api-call", func(w http.ResponseWriter, r *http.Request) {
				var payload struct {
					Header map[string]string `json:"header"`
					Data   string            `json:"data"`
				}
				if !assert.NoError(t, common.DecodeJson(r.Body, &payload)) {
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				body := `{"groups":[{"displayName":"gemini","buckets":[{"remainingFraction":0.5,"window":"5h"}]}]}`
				if kind == "codex" {
					assert.Equal(t, "acct-from-file", payload.Header["Chatgpt-Account-Id"])
					body = `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":50,"limit_window_seconds":18000}}}`
				} else {
					assert.JSONEq(t, `{"project":"proj-from-file"}`, payload.Data)
				}
				_, _ = w.Write(mustJSON(map[string]any{"status_code": http.StatusOK, "body": body}))
			})
			server := httptest.NewServer(mux)
			t.Cleanup(server.Close)
			resetUpstreamQuotaFixture(t, server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

			snapshot, err := GetUpstreamQuota(context.Background())
			require.NoError(t, err)
			require.Len(t, snapshot.Providers, 1)
			assert.Equal(t, 1, snapshot.Providers[0].QueriedCount)
			require.Len(t, snapshot.Providers[0].Windows, 1)
			assert.Equal(t, 50.0, snapshot.Providers[0].Windows[0].RemainingMin)
		})
	}
}

func TestUpstreamQuotaUnsupportedProviderSkipsApiCalls(t *testing.T) {
	files := []map[string]any{
		{"name": "x", "provider": "xai", "auth_index": "x"},
		{"name": "y", "provider": "Mystery", "auth_index": "y"},
	}
	server := newQuotaServerFixture(t, files, map[string]string{})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	assert.Equal(t, int64(1), server.credCalls.Load())
	assert.Equal(t, int64(0), server.apiCalls.Load())
	require.Len(t, snapshot.Providers, 2)
	for _, provider := range snapshot.Providers {
		assert.True(t, provider.Unsupported, provider.Provider)
		assert.Empty(t, provider.Windows)
	}
	assert.Equal(t, "xAI", snapshot.Providers[1].Label)
}

func TestUpstreamQuotaMetadataFallsBackToIdTokenClaims(t *testing.T) {
	claims := base64.RawURLEncoding.EncodeToString(mustJSON(map[string]any{
		"chatgpt_account_id": "acct-from-token",
	}))
	files := []map[string]any{
		{
			"name": "codex", "provider": "codex", "auth_index": "c",
			"id_token": "hdr." + claims + ".sig",
		},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"c": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":25,"limit_window_seconds":18000}}}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	require.Len(t, snapshot.Providers, 1)
	assert.Equal(t, 1, snapshot.Providers[0].QueriedCount)
	// The id_token claim supplied the account id required by Codex calls.
	assert.Equal(t, int64(1), server.apiCalls.Load())
}

func TestUpstreamQuotaMissingAccountIndexMarksProviderStale(t *testing.T) {
	files := []map[string]any{
		{"name": "no-index", "provider": "codex", "chatgpt_account_id": "acct"},
		{"name": "ok", "provider": "codex", "auth_index": "ok", "chatgpt_account_id": "acct2"},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"ok": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":30,"limit_window_seconds":18000}}}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	provider := snapshot.Providers[0]
	assert.Equal(t, 2, provider.AccountCount)
	assert.Equal(t, 1, provider.FailedCount)
	assert.Equal(t, 1, provider.QueriedCount)
	assert.True(t, provider.Stale)
	assert.True(t, snapshot.Stale)
	assert.Equal(t, "Upstream quota is temporarily unavailable", snapshot.Error)
}

func TestUpstreamQuotaInvalidPercentValuesAreRejected(t *testing.T) {
	files := []map[string]any{
		{"name": "codex", "provider": "codex", "auth_index": "c", "chatgpt_account_id": "acct"},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"c": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":150,"limit_window_seconds":18000}}}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	provider := snapshot.Providers[0]
	assert.Equal(t, 1, provider.FailedCount)
	assert.Equal(t, 0, provider.QueriedCount)
	assert.Empty(t, provider.Windows)
	assert.True(t, snapshot.Stale)
}

func TestUpstreamQuotaZeroRemainingReportsWindowUnavailable(t *testing.T) {
	files := []map[string]any{
		{"name": "a", "provider": "codex", "auth_index": "a", "chatgpt_account_id": "acct"},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"a": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":100,"limit_window_seconds":18000,"reset_after_seconds":600}}}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	window := snapshot.Providers[0].Windows[0]
	assert.InDelta(t, 0.0, window.RemainingMin, 0.001)
	assert.Equal(t, 0, window.AvailableCount)
	assert.Positive(t, window.ResetAt)
}

func TestUpstreamQuotaAuthFailureEntersCooldownAndSkipsUpstream(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	}))
	t.Cleanup(server.Close)
	keyFile := writeQuotaKeyFixture(t, "test-key")
	cache := resetUpstreamQuotaFixture(t, server.URL, keyFile, 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	assert.Equal(t, "CPA authentication failed", snapshot.Error)
	assert.True(t, snapshot.Stale)

	// Enter cooldown without replaying the 403: move the cache's expiry
	// backwards so the next call attempts a refresh but the cooldown gate
	// (not the upstream) rejects it.
	cache.mu.Lock()
	cache.cooldown = time.Now().Add(30 * time.Minute)
	cache.expires = time.Now().Add(-time.Second)
	cache.mu.Unlock()

	snapshot, err = GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	assert.Equal(t, "CPA authentication failed", snapshot.Error)
}

func TestUpstreamQuotaOuterCancellationReturnsStaleSnapshotWithoutRawError(t *testing.T) {
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-release
		_, _ = w.Write(mustJSON(map[string]any{"files": []any{}}))
	}))
	t.Cleanup(func() { close(release); server.Close() })
	resetUpstreamQuotaFixture(t, server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	var snapshot UpstreamQuotaSnapshot
	var err error
	go func() {
		defer close(done)
		snapshot, err = GetUpstreamQuota(ctx)
	}()
	time.Sleep(50 * time.Millisecond)
	cancel()
	<-done

	require.ErrorIs(t, err, context.Canceled)
	assert.Equal(t, "Upstream quota is temporarily unavailable", snapshot.Error)
	assert.True(t, snapshot.Stale)
	assert.True(t, snapshot.Enabled)
	// The raw context error must not leak into the user-facing message.
	assert.NotContains(t, snapshot.Error, "context canceled")
}

func TestUpstreamQuotaConcurrentCallersShareSingleRefresh(t *testing.T) {
	files := []map[string]any{
		{"name": "a", "provider": "codex", "auth_index": "a", "chatgpt_account_id": "acct"},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"a": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":20,"limit_window_seconds":18000}}}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	const callers = 8
	results := make(chan UpstreamQuotaSnapshot, callers)
	var wg sync.WaitGroup
	wg.Add(callers)
	for range callers {
		go func() {
			defer wg.Done()
			snapshot, err := GetUpstreamQuota(context.Background())
			assert.NoError(t, err)
			results <- snapshot
		}()
	}
	wg.Wait()
	close(results)

	snapshots := make([]UpstreamQuotaSnapshot, 0, callers)
	for snapshot := range results {
		snapshots = append(snapshots, snapshot)
	}
	assert.Len(t, snapshots, callers)
	for _, snapshot := range snapshots {
		assert.Len(t, snapshot.Providers, 1)
	}
	// The credential list is fetched once; each provider sample adds one
	// api-call. No caller triggered its own refresh.
	assert.Equal(t, int64(1), server.credCalls.Load())
	assert.Equal(t, int64(1), server.apiCalls.Load())
}

func TestUpstreamQuotaCacheServesSecondCallWithoutUpstreamRequests(t *testing.T) {
	files := []map[string]any{
		{"name": "a", "provider": "codex", "auth_index": "a", "chatgpt_account_id": "acct"},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"a": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":20,"limit_window_seconds":18000}}}`,
	})
	cache := resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	first, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	// Age the cache below its expiry instead of sleeping through it.
	cache.mu.Lock()
	cache.expires = time.Now().Add(time.Hour)
	cache.mu.Unlock()

	second, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	assert.Equal(t, first.Providers, second.Providers)
	assert.Equal(t, int64(1), server.credCalls.Load())
	assert.Equal(t, int64(1), server.apiCalls.Load())
}

func TestUpstreamQuotaRefreshFailureKeepsPreviousSnapshotAndMarksStale(t *testing.T) {
	files := []map[string]any{
		{"name": "a", "provider": "codex", "auth_index": "a", "chatgpt_account_id": "acct"},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"a": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":20,"limit_window_seconds":18000}}}`,
	})
	keyFile := writeQuotaKeyFixture(t, "test-key")
	cache := resetUpstreamQuotaFixture(t, server.server.URL, keyFile, 300)

	first, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	require.False(t, first.Stale)
	firstUpdated := first.UpdatedAt
	require.Positive(t, firstUpdated)

	// Age the cache, then break the key file so the next refresh fails.
	cache.mu.Lock()
	cache.expires = time.Now().Add(-time.Second)
	cache.mu.Unlock()
	require.NoError(t, os.WriteFile(keyFile, nil, 0o600))

	second, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	assert.True(t, second.Stale)
	assert.NotEmpty(t, second.Error)
	assert.Equal(t, firstUpdated, second.UpdatedAt)
	require.Len(t, second.Providers, 1)
	// The previous provider snapshot is retained for display.
	assert.Equal(t, first.Providers[0].Windows, second.Providers[0].Windows)
}

func TestUpstreamQuotaRedirectsAreNotFollowed(t *testing.T) {
	redirects := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v8/management/credentials" {
			http.Redirect(w, r, "/elsewhere", http.StatusFound)
			return
		}
		redirects++
		_, _ = w.Write(mustJSON(map[string]any{"files": []any{}}))
	}))
	t.Cleanup(server.Close)
	resetUpstreamQuotaFixture(t, server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	// 302 is outside the 2xx success range for request(), so the refresh
	// fails without following the redirect.
	assert.True(t, snapshot.Stale)
	assert.Equal(t, "Upstream quota is temporarily unavailable", snapshot.Error)
	assert.Equal(t, 0, redirects)
}

func TestUpstreamQuotaOversizedBodyIsRejected(t *testing.T) {
	files := []map[string]any{
		{"name": "a", "provider": "codex", "auth_index": "a", "chatgpt_account_id": "acct"},
	}
	// A 2MiB+ body must trip the body limit instead of being parsed.
	payload := make([]byte, (2<<20)+16)
	for i := range payload {
		payload[i] = 'a'
	}
	server := newQuotaServerFixture(t, files, map[string]string{"a": string(payload)})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	provider := snapshot.Providers[0]
	assert.Equal(t, 1, provider.FailedCount)
	assert.Empty(t, provider.Windows)
	assert.True(t, snapshot.Stale)
}

func TestUpstreamQuotaRefreshDeadlineIsBounded(t *testing.T) {
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-release
		_, _ = w.Write(mustJSON(map[string]any{"files": []any{}}))
	}))
	t.Cleanup(func() { close(release); server.Close() })
	cache := resetUpstreamQuotaFixture(t, server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	// Run the refresh on a context that is already cancelled: the request
	// must fail promptly instead of hanging on the blocked handler.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	cache.mu.Lock()
	cache.refresh(ctx)
	snapshot := cache.snapshot
	cache.mu.Unlock()

	assert.True(t, snapshot.Stale)
	assert.Equal(t, "Upstream quota is temporarily unavailable", snapshot.Error)
	assert.True(t, cache.expires.After(time.Now()))
}

// quotaFilterFixture builds a snapshot resembling a mixed-provider refresh.
func quotaFilterFixture() UpstreamQuotaSnapshot {
	return UpstreamQuotaSnapshot{
		Enabled:   true,
		UpdatedAt: 100,
		Providers: []UpstreamQuotaProvider{
			{Provider: "antigravity", Label: "Antigravity", AccountCount: 1, QueriedCount: 1,
				Windows: []UpstreamQuotaWindow{
					{Key: "Claude / GPT:86400", Label: "Claude / GPT · Daily limit", ModelType: "claude-gpt", RemainingMin: 80, RemainingMax: 80},
					{Key: "Gemini:18000", Label: "Gemini · 5-hour limit", ModelType: "gemini", RemainingMin: 50, RemainingMax: 50},
				}},
			{Provider: "codex", Label: "Codex", AccountCount: 1, QueriedCount: 1,
				Windows: []UpstreamQuotaWindow{
					{Key: "plus:18000", Label: "5-hour limit · plus", ModelType: "codex", RemainingMin: 90, RemainingMax: 90},
				}},
			{Provider: "xai", Label: "xAI", AccountCount: 1, Unsupported: true},
			{Provider: "other", Label: "Other upstream", AccountCount: 2, FailedCount: 2, Stale: true},
		},
	}
}

func TestUpstreamQuotaFilterSelections(t *testing.T) {
	base := quotaFilterFixture()

	t.Run("wildcard keeps everything and is not filtered", func(t *testing.T) {
		got := FilterUpstreamQuotaSnapshot(base, `["*"]`, `["*"]`)
		assert.Equal(t, base, got)
		assert.False(t, got.Filtered)
	})

	t.Run("provider filter drops providers and marks filtered", func(t *testing.T) {
		got := FilterUpstreamQuotaSnapshot(base, `["codex"]`, `["*"]`)
		assert.True(t, got.Filtered)
		require.Len(t, got.Providers, 1)
		assert.Equal(t, "codex", got.Providers[0].Provider)
	})

	t.Run("model type filter keeps provider without matched windows removed", func(t *testing.T) {
		got := FilterUpstreamQuotaSnapshot(base, `["*"]`, `["gemini"]`)
		assert.True(t, got.Filtered)
		// Codex loses its only windows and is removed; unsupported/failed
		// providers stay.
		require.Len(t, got.Providers, 3)
		assert.Equal(t, "antigravity", got.Providers[0].Provider)
		require.Len(t, got.Providers[0].Windows, 1)
		assert.Equal(t, "Gemini:18000", got.Providers[0].Windows[0].Key)
	})

	t.Run("empty selection hides all providers including unsupported ones", func(t *testing.T) {
		got := FilterUpstreamQuotaSnapshot(base, `[]`, `["*"]`)
		assert.True(t, got.Filtered)
		assert.Empty(t, got.Providers)

		got = FilterUpstreamQuotaSnapshot(base, `["*"]`, `[]`)
		assert.True(t, got.Filtered)
		assert.Empty(t, got.Providers)
	})

	t.Run("single provider partial model filter removes unselected windows", func(t *testing.T) {
		single := base
		single.Providers = base.Providers[:1]
		got := FilterUpstreamQuotaSnapshot(single, `["*"]`, `["gemini"]`)
		require.Len(t, got.Providers, 1)
		require.Len(t, got.Providers[0].Windows, 1)
		assert.Equal(t, "gemini", got.Providers[0].Windows[0].ModelType)
		assert.Len(t, base.Providers[0].Windows, 2)
	})

	t.Run("empty filters identify empty selection even without accounts", func(t *testing.T) {
		empty := UpstreamQuotaSnapshot{Enabled: true, Providers: []UpstreamQuotaProvider{}}
		got := FilterUpstreamQuotaSnapshot(empty, `[]`, `["*"]`)
		assert.True(t, got.Filtered)
		assert.Empty(t, got.Providers)
	})

	t.Run("invalid configuration disables filtering", func(t *testing.T) {
		got := FilterUpstreamQuotaSnapshot(base, `not-json`, `["*"]`)
		assert.Equal(t, base, got)
		got = FilterUpstreamQuotaSnapshot(base, `["*"]`, `{"a":1}`)
		assert.Equal(t, base, got)
	})

	t.Run("disabled snapshot is returned untouched", func(t *testing.T) {
		disabled := UpstreamQuotaSnapshot{Providers: []UpstreamQuotaProvider{}}
		got := FilterUpstreamQuotaSnapshot(disabled, `[]`, `[]`)
		assert.Equal(t, disabled, got)
		assert.False(t, got.Filtered)
	})
}

func TestUpstreamQuotaFilterDoesNotMutateSharedCacheSnapshot(t *testing.T) {
	base := quotaFilterFixture()
	_ = FilterUpstreamQuotaSnapshot(base, `["codex"]`, `["codex"]`)
	// The original snapshot and its nested windows must be unchanged.
	assert.Equal(t, quotaFilterFixture(), base)
	assert.Len(t, base.Providers, 4)
	assert.Len(t, base.Providers[0].Windows, 2)
}

func TestUpstreamQuotaSelectionValidation(t *testing.T) {
	for _, kind := range []string{"UpstreamQuotaProviders", "UpstreamQuotaModelTypes"} {
		for _, invalid := range []string{"", " ", "null", `{}`, `[1]`, `[null]`, `["unknown"]`, `["*","codex"]`, `not-json`} {
			t.Run(kind+"/"+invalid, func(t *testing.T) {
				assert.Error(t, console_setting.ValidateConsoleSettings(invalid, kind))
			})
		}
		for _, valid := range []string{`[]`, `["*"]`, `["codex"]`} {
			t.Run(kind+"/valid/"+valid, func(t *testing.T) {
				assert.NoError(t, console_setting.ValidateConsoleSettings(valid, kind))
			})
		}
	}
}

func TestUpstreamQuotaDisplayNamesValidation(t *testing.T) {
	normalized, err := console_setting.NormalizeUpstreamQuotaDisplayNames(`{"gemini":" 星链 ","codex":"GPT-5 计划"}`)
	require.NoError(t, err)
	assert.JSONEq(t, `{"codex":"GPT-5 计划","gemini":"星链"}`, normalized)

	// `{}` 恢复默认显示。
	normalized, err = console_setting.NormalizeUpstreamQuotaDisplayNames(`{}`)
	require.NoError(t, err)
	assert.Equal(t, `{}`, normalized)

	for _, invalid := range []string{
		"", "null", "[]", `{"gemini":1}`, `{"unknown":"x"}`, `{"gemini":"  "}`,
		`{"gemini":"a\nb"}`, `{"gemini":"` + strings.Repeat("长", 41) + `"}`,
	} {
		t.Run(invalid, func(t *testing.T) {
			_, err := console_setting.NormalizeUpstreamQuotaDisplayNames(invalid)
			assert.Error(t, err)
			assert.Error(t, console_setting.ValidateConsoleSettings(invalid, "UpstreamQuotaDisplayNames"))
		})
	}
	oversized := `{"gemini":"` + strings.Repeat("a", 4100) + `"}`
	_, err = console_setting.NormalizeUpstreamQuotaDisplayNames(oversized)
	assert.Error(t, err)
}

func TestUpstreamQuotaDisplayNamesParsing(t *testing.T) {
	previous := console_setting.GetConsoleSetting().UpstreamQuotaDisplayNames
	t.Cleanup(func() { console_setting.GetConsoleSetting().UpstreamQuotaDisplayNames = previous })

	console_setting.GetConsoleSetting().UpstreamQuotaDisplayNames = `{"gemini":"Gemini 3","xai":"Grok","bogus":"x"}`
	names := console_setting.GetUpstreamQuotaDisplayNames()
	assert.Equal(t, map[string]string{"gemini": "Gemini 3", "xai": "Grok"}, names)

	console_setting.GetConsoleSetting().UpstreamQuotaDisplayNames = `not-json`
	assert.Empty(t, console_setting.GetUpstreamQuotaDisplayNames())
}

func TestUpstreamQuotaWindowRemainingAverage(t *testing.T) {
	files := []map[string]any{
		{"name": "a", "provider": "codex", "auth_index": "a", "chatgpt_account_id": "acct-a"},
		{"name": "b", "provider": "codex", "auth_index": "b", "chatgpt_account_id": "acct-b"},
		{"name": "c", "provider": "codex", "auth_index": "c", "chatgpt_account_id": "acct-c"},
		{"name": "off", "provider": "codex", "auth_index": "off", "chatgpt_account_id": "acct-off", "disabled": true},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"a": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":80,"limit_window_seconds":18000}}}`,
		"b": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":80,"limit_window_seconds":18000}}}`,
		"c": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":20,"limit_window_seconds":18000}}}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	require.Len(t, snapshot.Providers, 1)
	window := snapshot.Providers[0].Windows[0]
	// 平均 40 而不是 min/max 区间中点 50。
	assert.InDelta(t, 40.0, window.RemainingAverage, 0.001)
	assert.InDelta(t, 20.0, window.RemainingMin, 0.001)
	assert.InDelta(t, 80.0, window.RemainingMax, 0.001)
	assert.Equal(t, 3, window.AccountCount)
}

func TestUpstreamQuotaZeroRemainingEntersAverage(t *testing.T) {
	files := []map[string]any{
		{"name": "a", "provider": "codex", "auth_index": "a", "chatgpt_account_id": "acct-a"},
		{"name": "b", "provider": "codex", "auth_index": "b", "chatgpt_account_id": "acct-b"},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"a": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":100,"limit_window_seconds":18000}}}`,
		"b": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":50,"limit_window_seconds":18000}}}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	window := snapshot.Providers[0].Windows[0]
	assert.InDelta(t, 25.0, window.RemainingAverage, 0.001)
}

func TestUpstreamQuotaStaleSampleStillParticipatesInAverage(t *testing.T) {
	failFirst := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v8/management/credentials":
			_, _ = w.Write(mustJSON(map[string]any{"files": []map[string]any{
				{"name": "a", "provider": "codex", "auth_index": "a", "chatgpt_account_id": "acct-a"},
				{"name": "b", "provider": "codex", "auth_index": "b", "chatgpt_account_id": "acct-b"},
			}}))
		case "/v8/management/requests/api-call":
			var payload struct {
				AuthIndex string `json:"authIndex"`
			}
			if common.DecodeJson(r.Body, &payload) != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if failFirst && payload.AuthIndex == "a" {
				w.WriteHeader(http.StatusBadGateway)
				return
			}
			used := 0
			if payload.AuthIndex == "b" {
				used = 60
			}
			body := fmt.Sprintf(`{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":%d,"limit_window_seconds":18000}}}`, used)
			_, _ = w.Write(mustJSON(map[string]any{"status_code": 200, "body": body}))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(server.Close)
	cache := resetUpstreamQuotaFixture(t, server.URL, writeQuotaKeyFixture(t, "test-key"), 300)
	first, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	require.Len(t, first.Providers, 1)
	assert.InDelta(t, 70.0, first.Providers[0].Windows[0].RemainingAverage, 0.001)
	failFirst = true
	cache.mu.Lock()
	cache.expires = time.Now().Add(-time.Second)
	cache.mu.Unlock()
	second, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	assert.True(t, second.Stale)
	require.Len(t, second.Providers, 1)
	assert.Equal(t, 1, second.Providers[0].FailedCount)
	assert.Equal(t, 2, second.Providers[0].Windows[0].AccountCount)
	assert.InDelta(t, 70.0, second.Providers[0].Windows[0].RemainingAverage, 0.001)
}

func TestUpstreamQuotaQueryFailureDoesNotCountAsZero(t *testing.T) {
	files := []map[string]any{
		{"name": "a", "provider": "codex", "auth_index": "a", "chatgpt_account_id": "acct-a"},
		{"name": "b", "provider": "codex", "auth_index": "b", "chatgpt_account_id": "acct-b"},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"b": `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":50,"limit_window_seconds":18000}}}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	// a 首次就查询失败且无历史 sample：不应按 0 计入平均。
	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	assert.True(t, snapshot.Stale)
	window := snapshot.Providers[0].Windows[0]
	assert.Equal(t, 1, window.AccountCount)
	assert.InDelta(t, 50.0, window.RemainingAverage, 0.001)
}

func TestUpstreamQuotaModelTypeAssignment(t *testing.T) {
	files := []map[string]any{
		{"name": "c", "provider": "codex", "auth_index": "c", "chatgpt_account_id": "acct"},
		{"name": "ag", "provider": "antigravity", "auth_index": "ag", "metadata": map[string]any{"project_id": "p"}},
	}
	server := newQuotaServerFixture(t, files, map[string]string{
		"c":  `{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":20,"limit_window_seconds":18000}}}`,
		"ag": `{"groups":[{"displayName":"claude-opus","buckets":[{"remainingFraction":0.5,"window":"5h"}]},{"displayName":"Gemini 4 Argon","buckets":[{"remainingFraction":0.6,"window":"weekly"}]},{"displayName":"mystery-model","buckets":[{"remainingFraction":0.7,"window":"1d"}]}]}`,
	})
	resetUpstreamQuotaFixture(t, server.server.URL, writeQuotaKeyFixture(t, "test-key"), 300)

	snapshot, err := GetUpstreamQuota(context.Background())
	require.NoError(t, err)
	require.Len(t, snapshot.Providers, 2)

	types := map[string]map[string]bool{}
	for _, provider := range snapshot.Providers {
		types[provider.Provider] = map[string]bool{}
		for _, window := range provider.Windows {
			types[provider.Provider][window.ModelType] = true
		}
	}
	assert.Equal(t, map[string]bool{"codex": true}, types["codex"])
	assert.Equal(t, map[string]bool{"claude-gpt": true, "gemini-argon": true, "other": true}, types["antigravity"])
}
