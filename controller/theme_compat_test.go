package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpdateOptionRejectsRetiredFrontendTheme(t *testing.T) {
	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Request = httptest.NewRequest(
		http.MethodPut,
		"/api/option/",
		strings.NewReader(`{"key":"theme.frontend","value":"classic"}`),
	)

	UpdateOption(context)

	assert.Equal(t, http.StatusOK, response.Code)
	assert.JSONEq(t, `{"success":false,"message":"The Classic frontend has been removed. The theme can only be set to default","message_key":"The Classic frontend has been removed. The theme can only be set to default"}`, response.Body.String())
}

func TestGetStatusAdvertisesDefaultDashboard(t *testing.T) {
	previousMap := common.OptionMap
	common.OptionMap = map[string]string{}
	t.Cleanup(func() { common.OptionMap = previousMap })
	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/status", nil)

	GetStatus(context)

	var payload struct {
		Success bool           `json:"success"`
		Data    map[string]any `json:"data"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &payload))
	assert.True(t, payload.Success)
	assert.Equal(t, "default", payload.Data["theme"])
}

func TestGetStatusAdvertisesAliyunCaptchaClientConfigOnly(t *testing.T) {
	previousMap := common.OptionMap
	previousEnabled, previousRegion := common.AliyunCaptchaCheckEnabled, common.AliyunCaptchaRegion
	previousPrefix, previousSceneID := common.AliyunCaptchaPrefix, common.AliyunCaptchaSceneId
	previousKeyID, previousKeySecret := common.AliyunCaptchaAccessKeyId, common.AliyunCaptchaAccessKeySecret
	common.OptionMap = map[string]string{}
	common.AliyunCaptchaCheckEnabled, common.AliyunCaptchaRegion = true, "sgp"
	common.AliyunCaptchaPrefix, common.AliyunCaptchaSceneId = "prefix-1", "scene-1"
	common.AliyunCaptchaAccessKeyId, common.AliyunCaptchaAccessKeySecret = "key-id", "key-secret"
	t.Cleanup(func() {
		common.OptionMap = previousMap
		common.AliyunCaptchaCheckEnabled, common.AliyunCaptchaRegion = previousEnabled, previousRegion
		common.AliyunCaptchaPrefix, common.AliyunCaptchaSceneId = previousPrefix, previousSceneID
		common.AliyunCaptchaAccessKeyId, common.AliyunCaptchaAccessKeySecret = previousKeyID, previousKeySecret
	})
	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/status", nil)

	GetStatus(context)

	var payload struct {
		Success bool           `json:"success"`
		Data    map[string]any `json:"data"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &payload))
	assert.True(t, payload.Success)
	assert.Equal(t, true, payload.Data["aliyun_captcha_check"])
	assert.Equal(t, "sgp", payload.Data["aliyun_captcha_region"])
	assert.Equal(t, "prefix-1", payload.Data["aliyun_captcha_prefix"])
	assert.Equal(t, "scene-1", payload.Data["aliyun_captcha_scene_id"])
	assert.NotContains(t, response.Body.String(), "key-id", "the AccessKey stays on the server")
	assert.NotContains(t, response.Body.String(), "key-secret")
}

func TestUpdateOptionKeepsCaptchaProvidersExclusiveAndConfigured(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousTurnstileEnabled, previousTurnstileSiteKey := common.TurnstileCheckEnabled, common.TurnstileSiteKey
	previousAliyunEnabled := common.AliyunCaptchaCheckEnabled
	previousPrefix, previousSceneID := common.AliyunCaptchaPrefix, common.AliyunCaptchaSceneId
	previousKeyID, previousKeySecret := common.AliyunCaptchaAccessKeyId, common.AliyunCaptchaAccessKeySecret
	t.Cleanup(func() {
		common.TurnstileCheckEnabled, common.TurnstileSiteKey = previousTurnstileEnabled, previousTurnstileSiteKey
		common.AliyunCaptchaCheckEnabled = previousAliyunEnabled
		common.AliyunCaptchaPrefix, common.AliyunCaptchaSceneId = previousPrefix, previousSceneID
		common.AliyunCaptchaAccessKeyId, common.AliyunCaptchaAccessKeySecret = previousKeyID, previousKeySecret
	})

	tests := []struct {
		name             string
		turnstileOn      bool
		aliyunOn         bool
		aliyunConfigured bool
		key              string
		value            any
		wantMessageKey   string
		wantMessage      string
	}{
		{
			name:           "Aliyun Captcha needs its settings before it is enabled",
			key:            "AliyunCaptchaCheckEnabled",
			value:          true,
			wantMessageKey: "Cannot enable Aliyun Captcha verification. Enter the Aliyun Captcha settings first.",
			wantMessage:    "Cannot enable Aliyun Captcha verification. Enter the Aliyun Captcha settings first.",
		},
		{
			name:             "Aliyun Captcha is not enabled next to Turnstile",
			turnstileOn:      true,
			aliyunConfigured: true,
			key:              "AliyunCaptchaCheckEnabled",
			value:            true,
			wantMessageKey:   "Turnstile and Aliyun Captcha cannot be enabled at the same time. Disable {{provider}} first.",
			wantMessage:      "Turnstile and Aliyun Captcha cannot be enabled at the same time. Disable Turnstile first.",
		},
		{
			name:             "Turnstile is not enabled next to Aliyun Captcha",
			aliyunOn:         true,
			aliyunConfigured: true,
			key:              "TurnstileCheckEnabled",
			value:            true,
			wantMessageKey:   "Turnstile and Aliyun Captcha cannot be enabled at the same time. Disable {{provider}} first.",
			wantMessage:      "Turnstile and Aliyun Captcha cannot be enabled at the same time. Disable Aliyun Captcha first.",
		},
		{
			name:           "the region selects the verification endpoint",
			key:            "AliyunCaptchaRegion",
			value:          "us",
			wantMessageKey: "Aliyun Captcha region must be cn or sgp",
			wantMessage:    "Aliyun Captcha region must be cn or sgp",
		},
		{
			name:           "a setting is a single line",
			key:            "AliyunCaptchaAccessKeySecret",
			value:          "first\nsecond",
			wantMessageKey: "Invalid parameters",
			wantMessage:    "Invalid parameters",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			common.TurnstileCheckEnabled, common.TurnstileSiteKey = tt.turnstileOn, "turnstile-site-key"
			common.AliyunCaptchaCheckEnabled = tt.aliyunOn
			common.AliyunCaptchaPrefix, common.AliyunCaptchaSceneId = "", ""
			common.AliyunCaptchaAccessKeyId, common.AliyunCaptchaAccessKeySecret = "", ""
			if tt.aliyunConfigured {
				common.AliyunCaptchaPrefix, common.AliyunCaptchaSceneId = "prefix-1", "scene-1"
				common.AliyunCaptchaAccessKeyId, common.AliyunCaptchaAccessKeySecret = "key-id", "key-secret"
			}
			body, err := common.Marshal(OptionUpdateRequest{Key: tt.key, Value: tt.value})
			require.NoError(t, err)
			response := httptest.NewRecorder()
			context, _ := gin.CreateTestContext(response)
			context.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(string(body)))

			UpdateOption(context)

			assert.Equal(t, http.StatusOK, response.Code)
			assert.Contains(t, response.Body.String(), `"success":false`)
			assert.Contains(t, response.Body.String(), `"message_key":"`+tt.wantMessageKey+`"`)
			assert.Contains(t, response.Body.String(), `"message":"`+tt.wantMessage+`"`)
		})
	}
}

func TestUpdateOptionStoresTrimmedAliyunCaptchaSettings(t *testing.T) {
	gin.SetMode(gin.TestMode)
	database, _ := newAuditTestDatabase(t, "sqlite", "")
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousOptions := common.OptionMap
	previousRedis, previousMemoryCache := common.RedisEnabled, common.MemoryCacheEnabled
	model.DB, model.LOG_DB = database, database
	common.OptionMap = map[string]string{}
	common.RedisEnabled, common.MemoryCacheEnabled = false, false
	// The handle is closed before TempDir cleanup runs: Windows cannot remove the open file.
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.OptionMap = previousOptions
		common.RedisEnabled, common.MemoryCacheEnabled = previousRedis, previousMemoryCache
		connection, err := database.DB()
		if err == nil {
			require.NoError(t, connection.Close())
		}
	})
	require.NoError(t, database.AutoMigrate(&model.Option{}, &model.AuditLog{}, &model.User{}))
	previousRegion := common.AliyunCaptchaRegion
	previousPrefix, previousSceneID := common.AliyunCaptchaPrefix, common.AliyunCaptchaSceneId
	previousKeyID, previousKeySecret := common.AliyunCaptchaAccessKeyId, common.AliyunCaptchaAccessKeySecret
	t.Cleanup(func() {
		common.AliyunCaptchaRegion = previousRegion
		common.AliyunCaptchaPrefix, common.AliyunCaptchaSceneId = previousPrefix, previousSceneID
		common.AliyunCaptchaAccessKeyId, common.AliyunCaptchaAccessKeySecret = previousKeyID, previousKeySecret
	})

	tests := []struct {
		key    string
		value  string
		want   string
		stored *string
	}{
		{key: "AliyunCaptchaRegion", value: "sgp", want: "sgp", stored: &common.AliyunCaptchaRegion},
		{key: "AliyunCaptchaPrefix", value: "  prefix-1\t", want: "prefix-1", stored: &common.AliyunCaptchaPrefix},
		{key: "AliyunCaptchaSceneId", value: " scene-1 ", want: "scene-1", stored: &common.AliyunCaptchaSceneId},
		{key: "AliyunCaptchaAccessKeyId", value: " key-id ", want: "key-id", stored: &common.AliyunCaptchaAccessKeyId},
		{key: "AliyunCaptchaAccessKeySecret", value: " key-secret ", want: "key-secret", stored: &common.AliyunCaptchaAccessKeySecret},
	}
	for _, tt := range tests {
		t.Run(tt.key, func(t *testing.T) {
			body, err := common.Marshal(OptionUpdateRequest{Key: tt.key, Value: tt.value})
			require.NoError(t, err)
			response := httptest.NewRecorder()
			context, _ := gin.CreateTestContext(response)
			context.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(string(body)))

			UpdateOption(context)

			assert.Equal(t, http.StatusOK, response.Code)
			assert.Contains(t, response.Body.String(), `"success":true`, response.Body.String())
			assert.Equal(t, tt.want, *tt.stored)
		})
	}
}
