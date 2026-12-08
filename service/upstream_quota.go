package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"golang.org/x/sync/singleflight"
)

const (
	quotaUnavailable = "Upstream quota is temporarily unavailable"
	quotaAuthFailed  = "CPA authentication failed"
	quotaInvalid     = "CPA quota response is invalid"
	quotaBodyLimit   = 2 << 20
)

var errQuotaAuth = errors.New(quotaAuthFailed)

// Upstream quotas are provider percentages, not New API billing units.
type UpstreamQuotaSnapshot struct {
	Enabled   bool                    `json:"enabled"`
	UpdatedAt int64                   `json:"updated_at"`
	Stale     bool                    `json:"stale"`
	Filtered  bool                    `json:"filtered,omitempty"`
	Error     string                  `json:"error,omitempty"`
	Providers []UpstreamQuotaProvider `json:"providers"`
	// DisplayNames 是模型类型的自定义显示别名（空表示使用默认显示）。
	DisplayNames map[string]string `json:"display_names,omitempty"`
}

type UpstreamQuotaProvider struct {
	Provider     string                `json:"provider"`
	Label        string                `json:"label"`
	AccountCount int                   `json:"account_count"`
	QueriedCount int                   `json:"queried_count"`
	FailedCount  int                   `json:"failed_count"`
	Unsupported  bool                  `json:"unsupported"`
	Stale        bool                  `json:"stale"`
	Windows      []UpstreamQuotaWindow `json:"windows"`
}

type UpstreamQuotaWindow struct {
	Key            string  `json:"key"`
	Label          string  `json:"label"`
	ModelType      string  `json:"model_type,omitempty"`
	WindowSeconds  int64   `json:"window_seconds,omitempty"`
	AccountCount   int     `json:"account_count"`
	AvailableCount int     `json:"available_count"`
	RemainingMin   float64 `json:"remaining_min"`
	RemainingMax   float64 `json:"remaining_max"`
	// RemainingAverage 是所有参与账号剩余量的加权平均（0 是真实值，不用 omitempty）。
	RemainingAverage float64 `json:"remaining_average"`
	ResetAt          int64   `json:"reset_at,omitempty"`
}

type quotaAccount struct {
	Name       string          `json:"name"`
	Provider   string          `json:"provider"`
	Type       string          `json:"type"`
	AuthIndex  json.RawMessage `json:"auth_index"`
	AuthIndex2 json.RawMessage `json:"authIndex"`
	Disabled   bool            `json:"disabled"`
	ProjectID  string          `json:"project_id"`
	AccountID  string          `json:"chatgpt_account_id"`
	IDToken    json.RawMessage `json:"id_token"`
	Metadata   json.RawMessage `json:"metadata"`
	Attributes json.RawMessage `json:"attributes"`
}

type quotaSample struct {
	windows []UpstreamQuotaWindow
	updated int64
}

type upstreamQuotaCache struct {
	mu           sync.Mutex
	flight       singleflight.Group
	baseURL      string
	keyFile      string
	encryptedKey string
	interval     time.Duration
	client       *http.Client
	snapshot     UpstreamQuotaSnapshot
	expires      time.Time
	cooldown     time.Time
	samples      map[string]quotaSample
}

var upstreamQuotaState struct {
	sync.Mutex
	cache *upstreamQuotaCache
}

func UpstreamQuotaEnabled() bool {
	base, key, _ := console_setting.GetUpstreamQuotaConnection()
	if key != "" {
		return base != "" || strings.TrimSpace(os.Getenv("CPA_QUOTA_BASE_URL")) != ""
	}
	return strings.TrimSpace(os.Getenv("CPA_QUOTA_BASE_URL")) != "" && strings.TrimSpace(os.Getenv("CPA_QUOTA_KEY_FILE")) != ""
}

// parseUpstreamQuotaSelection 解析供应商/模型类型筛选配置。
// 返回 (nil, true) 表示通配不过滤；(map, true) 表示按 ID 集合过滤；
// (nil, false) 表示配置无效，调用方应放弃过滤以保持默认展示。
func parseUpstreamQuotaSelection(setting string) (map[string]bool, bool) {
	var list []string
	if common.UnmarshalJsonStr(setting, &list) != nil || list == nil {
		return nil, false
	}
	if slices.Contains(list, "*") {
		return nil, true
	}
	allowed := make(map[string]bool, len(list))
	for _, id := range list {
		allowed[id] = true
	}
	return allowed, true
}

// FilterUpstreamQuotaSnapshot 对返回的快照副本执行展示过滤，
// 不修改共享缓存中的原始快照。过滤掉全部供应商或任一窗口时置 Filtered。
func FilterUpstreamQuotaSnapshot(snapshot UpstreamQuotaSnapshot, providersSetting, modelTypesSetting string) UpstreamQuotaSnapshot {
	if !snapshot.Enabled {
		return snapshot
	}
	allowedProviders, ok := parseUpstreamQuotaSelection(providersSetting)
	if !ok {
		return snapshot
	}
	allowedTypes, ok := parseUpstreamQuotaSelection(modelTypesSetting)
	if !ok {
		return snapshot
	}
	if (allowedProviders != nil && len(allowedProviders) == 0) || (allowedTypes != nil && len(allowedTypes) == 0) {
		snapshot.Filtered = true
		snapshot.Providers = []UpstreamQuotaProvider{}
		return snapshot
	}
	filtered := false
	providers := make([]UpstreamQuotaProvider, 0, len(snapshot.Providers))
	for _, provider := range snapshot.Providers {
		if allowedProviders != nil && !allowedProviders[provider.Provider] {
			filtered = true
			continue
		}
		if allowedTypes != nil {
			windows := make([]UpstreamQuotaWindow, 0, len(provider.Windows))
			for _, window := range provider.Windows {
				if allowedTypes[window.ModelType] {
					windows = append(windows, window)
				}
			}
			// 原本有窗口但被类型过滤清空的供应商不再展示；
			// unsupported 或原本就无数据的供应商保留。
			if len(provider.Windows) > 0 && len(windows) == 0 {
				filtered = true
				continue
			}
			if len(windows) != len(provider.Windows) {
				filtered = true
			}
			provider.Windows = windows
		}
		providers = append(providers, provider)
	}
	if !filtered {
		return snapshot
	}
	snapshot.Filtered = true
	snapshot.Providers = providers
	return snapshot
}

func GetUpstreamQuota(ctx context.Context) (UpstreamQuotaSnapshot, error) {
	if !UpstreamQuotaEnabled() {
		return UpstreamQuotaSnapshot{Providers: []UpstreamQuotaProvider{}}, nil
	}
	base, encryptedKey, seconds := console_setting.GetUpstreamQuotaConnection()
	keyFile := ""
	if encryptedKey == "" {
		// Legacy file configuration remains usable until a console key is saved.
		base = os.Getenv("CPA_QUOTA_BASE_URL")
		keyFile = strings.TrimSpace(os.Getenv("CPA_QUOTA_KEY_FILE"))
		seconds, _ = strconv.Atoi(os.Getenv("CPA_QUOTA_REFRESH_SECONDS"))
	} else if base == "" {
		base = os.Getenv("CPA_QUOTA_BASE_URL")
	}
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	if seconds < 60 || seconds > 3600 {
		seconds = 300
	}
	upstreamQuotaState.Lock()
	cache := upstreamQuotaState.cache
	if cache == nil || cache.baseURL != base || cache.keyFile != keyFile || cache.encryptedKey != encryptedKey || cache.interval != time.Duration(seconds)*time.Second {
		cache = &upstreamQuotaCache{
			baseURL: base, keyFile: keyFile, encryptedKey: encryptedKey, interval: time.Duration(seconds) * time.Second,
			client:  &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
			samples: make(map[string]quotaSample),
		}
		upstreamQuotaState.cache = cache
	}
	upstreamQuotaState.Unlock()
	if cache.mu.TryLock() {
		if time.Now().Before(cache.expires) {
			snapshot := cache.snapshot
			cache.mu.Unlock()
			return snapshot, nil
		}
		cache.mu.Unlock()
	}
	result := cache.flight.DoChan("refresh", func() (any, error) {
		cache.mu.Lock()
		defer cache.mu.Unlock()
		if time.Now().Before(cache.expires) {
			return cache.snapshot, nil
		}
		refreshCtx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()
		cache.refresh(refreshCtx)
		return cache.snapshot, nil
	})
	select {
	case <-ctx.Done():
		return UpstreamQuotaSnapshot{Enabled: true, Stale: true, Error: quotaUnavailable, Providers: []UpstreamQuotaProvider{}}, ctx.Err()
	case value := <-result:
		return value.Val.(UpstreamQuotaSnapshot), value.Err
	}
}

func (cache *upstreamQuotaCache) request(ctx context.Context, key, method, path string, body any, dest any) error {
	if time.Now().Before(cache.cooldown) {
		return errQuotaAuth
	}
	var reader io.Reader
	if body != nil {
		encoded, err := common.Marshal(body)
		if err != nil {
			return errors.New(quotaInvalid)
		}
		reader = bytes.NewReader(encoded)
	}
	req, err := http.NewRequestWithContext(ctx, method, cache.baseURL+path, reader)
	if err != nil {
		return errors.New(quotaUnavailable)
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	resp, err := cache.client.Do(req)
	if err != nil {
		return errors.New(quotaUnavailable)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		cache.cooldown = time.Now().Add(30 * time.Minute)
		return errQuotaAuth
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return errors.New(quotaUnavailable)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, quotaBodyLimit+1))
	if err != nil || len(data) > quotaBodyLimit || common.Unmarshal(data, dest) != nil {
		return errors.New(quotaInvalid)
	}
	return nil
}

func (cache *upstreamQuotaCache) refresh(ctx context.Context) {
	now := time.Now()
	cache.expires = now.Add(cache.interval)
	fail := func(message string) {
		cache.snapshot.Enabled = true
		cache.snapshot.Stale = true
		cache.snapshot.Error = message
		if cache.snapshot.Providers == nil {
			cache.snapshot.Providers = []UpstreamQuotaProvider{}
		}
		if message == quotaAuthFailed {
			cache.expires = cache.cooldown
		}
	}
	base, err := url.Parse(cache.baseURL)
	if err != nil || base.Host == "" || base.User != nil || base.RawQuery != "" || base.Fragment != "" || base.Path != "" || (base.Scheme != "http" && base.Scheme != "https") {
		fail(quotaUnavailable)
		return
	}
	var key string
	if cache.encryptedKey != "" {
		key, err = console_setting.DecryptUpstreamQuotaKey(cache.encryptedKey)
		if err != nil {
			fail(quotaUnavailable)
			return
		}
	} else {
		file, openErr := os.Open(cache.keyFile)
		if openErr != nil {
			fail(quotaUnavailable)
			return
		}
		data, readErr := io.ReadAll(io.LimitReader(file, 4097))
		file.Close()
		if readErr != nil || len(data) > 4096 {
			clear(data)
			fail(quotaUnavailable)
			return
		}
		key = strings.TrimSpace(strings.TrimPrefix(string(data), "\xef\xbb\xbf"))
		clear(data)
	}
	if key == "" || strings.ContainsAny(key, "\r\n") {
		fail(quotaUnavailable)
		return
	}
	var response struct {
		Files       []quotaAccount `json:"files"`
		Credentials []quotaAccount `json:"credentials"`
		Data        []quotaAccount `json:"data"`
	}
	if err = cache.request(ctx, key, http.MethodGet, "/v8/management/credentials", nil, &response); err != nil {
		fail(err.Error())
		return
	}
	accounts := response.Files
	if accounts == nil {
		accounts = response.Credentials
	}
	if accounts == nil {
		accounts = response.Data
	}
	if accounts == nil {
		fail(quotaInvalid)
		return
	}
	providers := make(map[string]*UpstreamQuotaProvider)
	windows := make(map[string]map[string]*UpstreamQuotaWindow)
	retained := make(map[string]quotaSample)
	updated := int64(0)
	anyFailure := false
	for _, account := range accounts {
		if account.Disabled {
			continue
		}
		kind := strings.ToLower(account.Provider)
		if kind == "" {
			kind = strings.ToLower(account.Type)
		}
		label := "Other upstream"
		if kind != "codex" && kind != "antigravity" && kind != "xai" {
			kind = "other"
		}
		switch kind {
		case "codex":
			label = "Codex"
		case "antigravity":
			label = "Antigravity"
		case "xai":
			label = "xAI"
		}
		provider := providers[kind]
		if provider == nil {
			provider = &UpstreamQuotaProvider{Provider: kind, Label: label, Unsupported: kind == "xai" || kind == "other", Windows: []UpstreamQuotaWindow{}}
			providers[kind] = provider
			windows[kind] = make(map[string]*UpstreamQuotaWindow)
		}
		provider.AccountCount++
		if provider.Unsupported {
			continue
		}
		index := quotaAuthIndex(account)
		sampleKey := kind + ":" + index
		if index == "" {
			sampleKey += account.Name
		}
		values, queryErr := cache.queryAccount(ctx, key, account, kind, index)
		sample := quotaSample{windows: values, updated: now.Unix()}
		if queryErr != nil {
			provider.FailedCount++
			provider.Stale = true
			anyFailure = true
			sample = cache.samples[sampleKey]
		}
		if len(sample.windows) == 0 {
			continue
		}
		provider.QueriedCount++
		retained[sampleKey] = sample
		if updated == 0 || sample.updated < updated {
			updated = sample.updated
		}
		for _, value := range sample.windows {
			entry := windows[kind][value.Key]
			if entry == nil {
				copy := value
				entry = &copy
				windows[kind][value.Key] = entry
			} else {
				entry.AccountCount += value.AccountCount
				entry.AvailableCount += value.AvailableCount
				entry.RemainingMin = min(entry.RemainingMin, value.RemainingMin)
				entry.RemainingMax = max(entry.RemainingMax, value.RemainingMax)
				// 按账号数加权平均，0 是真实剩余量。
				entry.RemainingAverage = (entry.RemainingAverage*float64(entry.AccountCount-value.AccountCount) + value.RemainingAverage*float64(value.AccountCount)) / float64(entry.AccountCount)
				if value.ResetAt > now.Unix() && (entry.ResetAt <= now.Unix() || value.ResetAt < entry.ResetAt) {
					entry.ResetAt = value.ResetAt
				}
			}
		}
	}
	snapshot := UpstreamQuotaSnapshot{Enabled: true, UpdatedAt: updated, Stale: anyFailure, Providers: []UpstreamQuotaProvider{}}
	for _, provider := range providers {
		for _, value := range windows[provider.Provider] {
			provider.Windows = append(provider.Windows, *value)
		}
		slices.SortFunc(provider.Windows, func(a, b UpstreamQuotaWindow) int { return strings.Compare(a.Key, b.Key) })
		snapshot.Providers = append(snapshot.Providers, *provider)
	}
	slices.SortFunc(snapshot.Providers, func(a, b UpstreamQuotaProvider) int { return strings.Compare(a.Provider, b.Provider) })
	if anyFailure {
		snapshot.Error = quotaUnavailable
	}
	if time.Now().Before(cache.cooldown) {
		snapshot.Error = quotaAuthFailed
		cache.expires = cache.cooldown
	}
	cache.samples = retained
	cache.snapshot = snapshot
}

func quotaAuthIndex(account quotaAccount) string {
	for _, raw := range []json.RawMessage{account.AuthIndex, account.AuthIndex2} {
		var value string
		if common.Unmarshal(raw, &value) == nil && value != "" {
			return value
		}
		var number json.Number
		if common.Unmarshal(raw, &number) == nil && number.String() != "" && number.String() != "null" {
			return number.String()
		}
	}
	return ""
}

func quotaMetadata(account quotaAccount) (string, string) {
	project, accountID := account.ProjectID, account.AccountID
	for _, raw := range []json.RawMessage{account.Metadata, account.Attributes, account.IDToken} {
		var values map[string]json.RawMessage
		if common.Unmarshal(raw, &values) != nil {
			var token string
			if common.Unmarshal(raw, &token) != nil {
				continue
			}
			parts := strings.Split(token, ".")
			if len(parts) != 3 {
				continue
			}
			decoded, err := base64.RawURLEncoding.DecodeString(parts[1])
			if err != nil || common.Unmarshal(decoded, &values) != nil {
				continue
			}
		}
		for _, field := range []string{"project_id", "projectId", "gemini_virtual_project"} {
			if project == "" {
				common.Unmarshal(values[field], &project)
			}
		}
		for _, field := range []string{"chatgpt_account_id", "chatgptAccountId"} {
			if accountID == "" {
				common.Unmarshal(values[field], &accountID)
			}
		}
		if accountID == "" {
			var auth struct {
				AccountID string `json:"chatgpt_account_id"`
			}
			if common.Unmarshal(values["https://api.openai.com/auth"], &auth) == nil {
				accountID = auth.AccountID
			}
		}
		if accountID == "" && len(values["id_token"]) > 0 {
			_, accountID = quotaMetadata(quotaAccount{IDToken: values["id_token"]})
		}
	}
	return project, accountID
}

func (cache *upstreamQuotaCache) queryAccount(ctx context.Context, key string, account quotaAccount, kind, index string) ([]UpstreamQuotaWindow, error) {
	if index == "" {
		return nil, errors.New(quotaInvalid)
	}
	project, accountID := quotaMetadata(account)
	needsMetadata := (kind == "antigravity" && project == "") || (kind == "codex" && accountID == "")
	if needsMetadata && account.Name != "" {
		var credential struct {
			quotaAccount
			Installed struct {
				ProjectID string `json:"project_id"`
			} `json:"installed"`
			Web struct {
				ProjectID string `json:"project_id"`
			} `json:"web"`
		}
		err := cache.request(ctx, key, http.MethodGet, "/v8/management/credentials/download?name="+url.QueryEscape(account.Name), nil, &credential)
		if err != nil {
			return nil, err
		}
		project, accountID = quotaMetadata(credential.quotaAccount)
		if project == "" {
			project = credential.Installed.ProjectID
		}
		if project == "" {
			project = credential.Web.ProjectID
		}
	}
	header := map[string]string{"Authorization": "Bearer $TOKEN$", "Content-Type": "application/json"}
	method, endpoint, payload := http.MethodGet, "https://chatgpt.com/backend-api/wham/usage", ""
	if kind == "codex" {
		if accountID == "" {
			return nil, errors.New(quotaInvalid)
		}
		header["Chatgpt-Account-Id"] = accountID
		header["User-Agent"] = "codex-tui/0.149.1 (Mac OS 26.5.2; arm64)"
	} else {
		if project == "" {
			return nil, errors.New(quotaInvalid)
		}
		method, endpoint = http.MethodPost, "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary"
		header["User-Agent"] = "antigravity/hub/2.23.0 darwin/arm64"
		encoded, err := common.Marshal(map[string]string{"project": project})
		if err != nil {
			return nil, errors.New(quotaInvalid)
		}
		payload = string(encoded)
	}
	var response struct {
		StatusCode int             `json:"status_code"`
		Body       json.RawMessage `json:"body"`
	}
	err := cache.request(ctx, key, http.MethodPost, "/v8/management/requests/api-call", map[string]any{
		"authIndex": index, "method": method, "url": endpoint, "header": header, "data": payload,
	}, &response)
	if err != nil {
		return nil, err
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, errors.New(quotaUnavailable)
	}
	body := []byte(response.Body)
	if common.GetJsonType(response.Body) == "string" {
		var text string
		if common.Unmarshal(response.Body, &text) != nil {
			return nil, errors.New(quotaInvalid)
		}
		body = []byte(text)
	}
	if kind == "codex" {
		return parseCodexQuota(body, time.Now())
	}
	return parseAntigravityQuota(body, time.Now())
}

func parseCodexQuota(body []byte, now time.Time) ([]UpstreamQuotaWindow, error) {
	type limit struct {
		Used       *float64 `json:"used_percent"`
		Seconds    int64    `json:"limit_window_seconds"`
		ResetAt    int64    `json:"reset_at"`
		ResetAfter int64    `json:"reset_after_seconds"`
	}
	var response struct {
		Plan      string `json:"plan_type"`
		RateLimit struct {
			Primary   *limit `json:"primary_window"`
			Secondary *limit `json:"secondary_window"`
		} `json:"rate_limit"`
	}
	if common.Unmarshal(body, &response) != nil {
		return nil, errors.New(quotaInvalid)
	}
	plan := strings.ToLower(response.Plan)
	if !slices.Contains([]string{"free", "plus", "pro", "team", "business", "enterprise", "edu"}, plan) {
		plan = "unknown"
	}
	windows := []UpstreamQuotaWindow{}
	for i, value := range []*limit{response.RateLimit.Primary, response.RateLimit.Secondary} {
		if value == nil || value.Used == nil || !validQuotaPercent(*value.Used, 100) {
			continue
		}
		seconds := value.Seconds
		if seconds <= 0 {
			if i == 0 {
				seconds = 18000
			} else {
				seconds = 604800
			}
		}
		reset := value.ResetAt
		if reset <= 0 && value.ResetAfter > 0 {
			reset = now.Unix() + value.ResetAfter
		}
		if reset <= now.Unix() {
			reset = 0
		}
		remaining := 100 - *value.Used
		window := UpstreamQuotaWindow{Key: plan + ":" + strconv.FormatInt(seconds, 10), Label: quotaWindowLabel(seconds) + " · " + plan, WindowSeconds: seconds, AccountCount: 1, RemainingMin: remaining, RemainingMax: remaining, RemainingAverage: remaining, ResetAt: reset}
		if remaining > 0 {
			window.AvailableCount = 1
		}
		windows = append(windows, window)
	}
	if len(windows) == 0 {
		return nil, errors.New(quotaInvalid)
	}
	for i := range windows {
		windows[i].ModelType = "codex"
	}
	// Every Codex window constrains the same account.
	if slices.ContainsFunc(windows, func(window UpstreamQuotaWindow) bool { return window.RemainingMin <= 0 }) {
		for i := range windows {
			windows[i].AvailableCount = 0
		}
	}
	return windows, nil
}

func parseAntigravityQuota(body []byte, now time.Time) ([]UpstreamQuotaWindow, error) {
	var response struct {
		Groups []struct {
			DisplayName string `json:"displayName"`
			Buckets     []struct {
				Remaining *float64 `json:"remainingFraction"`
				Window    string   `json:"window"`
				Reset     string   `json:"resetTime"`
			} `json:"buckets"`
		} `json:"groups"`
	}
	if common.Unmarshal(body, &response) != nil {
		return nil, errors.New(quotaInvalid)
	}
	windows := []UpstreamQuotaWindow{}
	for _, group := range response.Groups {
		label := "Other models"
		name := strings.ToLower(group.DisplayName)
		if strings.Contains(name, "claude") || strings.Contains(name, "gpt") {
			label = "Claude / GPT"
		} else if strings.Contains(name, "gemini 4 argon") {
			label = "Gemini 4 Argon"
		} else if strings.Contains(name, "gemini") {
			label = "Gemini"
		}
		for _, bucket := range group.Buckets {
			if bucket.Remaining == nil || !validQuotaPercent(*bucket.Remaining, 1) {
				continue
			}
			seconds := int64(0)
			switch strings.ToLower(bucket.Window) {
			case "5h", "five_hour", "five_hour_limit":
				seconds = 18000
			case "1d", "24h", "daily", "daily_limit":
				seconds = 86400
			case "7d", "weekly", "weekly_limit":
				seconds = 604800
			case "30d", "monthly", "monthly_limit":
				seconds = 2592000
			}
			reset := int64(0)
			if parsed, err := time.Parse(time.RFC3339, bucket.Reset); err == nil && parsed.After(now) {
				reset = parsed.Unix()
			}
			remaining := *bucket.Remaining * 100
			window := UpstreamQuotaWindow{Key: label + ":" + strconv.FormatInt(seconds, 10), Label: label + " · " + quotaWindowLabel(seconds), WindowSeconds: seconds, AccountCount: 1, RemainingMin: remaining, RemainingMax: remaining, RemainingAverage: remaining, ResetAt: reset}
			if remaining > 0 {
				window.AvailableCount = 1
			}
			// Duplicate buckets for the same model pool are one account sample.
			idx := slices.IndexFunc(windows, func(value UpstreamQuotaWindow) bool { return value.Key == window.Key })
			if idx < 0 {
				windows = append(windows, window)
			} else {
				windows[idx].RemainingMin = min(windows[idx].RemainingMin, remaining)
				windows[idx].RemainingMax = min(windows[idx].RemainingMax, remaining)
				// 同一账号重复桶按最低值代表实际额度，不重复计账号。
				windows[idx].RemainingAverage = min(windows[idx].RemainingAverage, remaining)
				windows[idx].AvailableCount = min(windows[idx].AvailableCount, window.AvailableCount)
				if reset > 0 && (windows[idx].ResetAt == 0 || reset < windows[idx].ResetAt) {
					windows[idx].ResetAt = reset
				}
			}
		}
	}
	if len(windows) == 0 {
		return nil, errors.New(quotaInvalid)
	}
	for i := range windows {
		pool, _, _ := strings.Cut(windows[i].Key, ":")
		switch {
		case strings.Contains(strings.ToLower(pool), "claude") || strings.Contains(strings.ToLower(pool), "gpt"):
			windows[i].ModelType = "claude-gpt"
		case strings.Contains(strings.ToLower(pool), "argon"):
			windows[i].ModelType = "gemini-argon"
		case strings.Contains(strings.ToLower(pool), "gemini"):
			windows[i].ModelType = "gemini"
		default:
			windows[i].ModelType = "other"
		}
	}
	for i := range windows {
		pool, _, _ := strings.Cut(windows[i].Key, ":")
		if slices.ContainsFunc(windows, func(value UpstreamQuotaWindow) bool {
			group, _, _ := strings.Cut(value.Key, ":")
			return group == pool && value.RemainingMin <= 0
		}) {
			windows[i].AvailableCount = 0
		}
	}
	return windows, nil
}

func validQuotaPercent(value, maximum float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0) && value >= 0 && value <= maximum
}

func quotaWindowLabel(seconds int64) string {
	switch seconds {
	case 18000:
		return "5-hour limit"
	case 86400:
		return "Daily limit"
	case 604800:
		return "Weekly limit"
	case 2592000:
		return "Monthly limit"
	default:
		return "Quota window"
	}
}
