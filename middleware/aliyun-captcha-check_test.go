package middleware

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// useAliyunCaptchaTestSetup enables Aliyun Captcha with test credentials and
// restores the settings and endpoints when the test ends.
func useAliyunCaptchaTestSetup(t *testing.T) {
	t.Helper()

	previousEnabled := common.AliyunCaptchaCheckEnabled
	previousRegion := common.AliyunCaptchaRegion
	previousKeyID := common.AliyunCaptchaAccessKeyId
	previousKeySecret := common.AliyunCaptchaAccessKeySecret
	previousSceneID := common.AliyunCaptchaSceneId
	previousEndpoints := maps.Clone(aliyunCaptchaEndpoints)

	common.AliyunCaptchaCheckEnabled = true
	common.AliyunCaptchaRegion = "cn"
	common.AliyunCaptchaAccessKeyId = "test-access-key-id"
	common.AliyunCaptchaAccessKeySecret = "test-access-key-secret"
	common.AliyunCaptchaSceneId = "test-scene"
	t.Cleanup(func() {
		common.AliyunCaptchaCheckEnabled = previousEnabled
		common.AliyunCaptchaRegion = previousRegion
		common.AliyunCaptchaAccessKeyId = previousKeyID
		common.AliyunCaptchaAccessKeySecret = previousKeySecret
		common.AliyunCaptchaSceneId = previousSceneID
		maps.Copy(aliyunCaptchaEndpoints, previousEndpoints)
	})
}

func newAliyunCaptchaTestRouter() *gin.Engine {
	router := gin.New()
	router.POST("/protected", AliyunCaptchaCheck(), func(c *gin.Context) {
		c.String(http.StatusNoContent, "")
	})
	return router
}

func performAliyunCaptchaRequest(router http.Handler, query string) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/protected"+query, nil))
	return recorder
}

type captchaCheckErrorBody struct {
	Success    bool   `json:"success"`
	Message    string `json:"message"`
	MessageKey string `json:"message_key"`
}

func TestSignAliyunOpenAPIRequestMatchesAliyunDocumentationSample(t *testing.T) {
	// The request, date, nonce and keys are the fixed-parameter sample of
	// https://help.aliyun.com/zh/sdk/product-overview/v3-request-structure-and-signature
	request := httptest.NewRequest(http.MethodPost, "https://ecs.cn-shanghai.aliyuncs.com/?ImageId=win2019_1809_x64_dtc_zh-cn_40G_alibase_20230811.vhd&RegionId=cn-shanghai", nil)
	request.Header.Set("X-Acs-Action", "RunInstances")
	request.Header.Set("X-Acs-Version", "2014-05-26")
	sampleDate := time.Date(2023, 10, 26, 18, 22, 32, 0, time.FixedZone("CST", 8*3600))

	signAliyunOpenAPIRequest(request, nil, "YourAccessKeyId", "YourAccessKeySecret", sampleDate, "3156853299f313e23d1673dc12e1703d")

	assert.Equal(t, "2023-10-26T10:22:32Z", request.Header.Get("X-Acs-Date"), "the date header is UTC")
	assert.Equal(t, "3156853299f313e23d1673dc12e1703d", request.Header.Get("X-Acs-Signature-Nonce"))
	assert.Equal(t, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", request.Header.Get("X-Acs-Content-Sha256"))
	assert.Equal(t,
		"ACS3-HMAC-SHA256 Credential=YourAccessKeyId,SignedHeaders=host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version,Signature=06563a9e1b43f5dfe96b81484da74bceab24a1d853912eee15083a6f0f3283c0",
		request.Header.Get("Authorization"))
}

func TestAliyunCaptchaCheckSendsSignedVerifyIntelligentCaptcha(t *testing.T) {
	gin.SetMode(gin.TestMode)
	useAliyunCaptchaTestSetup(t)

	var received *http.Request
	var receivedBody []byte
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received = r
		receivedBody, _ = io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"RequestId":"req-1","Success":true,"Code":"Success","Message":"success","Result":{"VerifyResult":true,"VerifyCode":"T001","CertifyId":"certify-1"}}`))
	}))
	defer server.Close()
	aliyunCaptchaEndpoints["cn"] = server.URL

	const captchaVerifyParam = "eyJjZXJ0aWZ5SWQ++/=="
	recorder := performAliyunCaptchaRequest(newAliyunCaptchaTestRouter(), "?captcha="+url.QueryEscape(captchaVerifyParam))

	assert.Equal(t, http.StatusNoContent, recorder.Code, "an accepted param reaches the handler: %s", recorder.Body.String())
	require.NotNil(t, received, "the param is verified by Aliyun")
	assert.Equal(t, http.MethodPost, received.Method)
	assert.Equal(t, "/", received.URL.Path)
	assert.Empty(t, received.URL.RawQuery, "the parameters travel as form data, not in the query")
	assert.Equal(t, "VerifyIntelligentCaptcha", received.Header.Get("X-Acs-Action"))
	assert.Equal(t, "2023-03-05", received.Header.Get("X-Acs-Version"))
	assert.Equal(t, "application/x-www-form-urlencoded", received.Header.Get("Content-Type"))
	assert.Regexp(t, regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$`), received.Header.Get("X-Acs-Date"))
	assert.Regexp(t, regexp.MustCompile(`^[0-9a-f]{32}$`), received.Header.Get("X-Acs-Signature-Nonce"))
	assert.Regexp(t, regexp.MustCompile(
		`^ACS3-HMAC-SHA256 Credential=test-access-key-id,SignedHeaders=content-type;host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version,Signature=[0-9a-f]{64}$`),
		received.Header.Get("Authorization"))

	bodyHash := sha256.Sum256(receivedBody)
	assert.Equal(t, hex.EncodeToString(bodyHash[:]), received.Header.Get("X-Acs-Content-Sha256"))
	form, err := url.ParseQuery(string(receivedBody))
	require.NoError(t, err)
	assert.Equal(t, captchaVerifyParam, form.Get("CaptchaVerifyParam"))
	assert.Equal(t, "test-scene", form.Get("SceneId"), "the scene ID is sent so a param of another scene is refused")
	assert.Len(t, form, 2)
}

func TestAliyunCaptchaCheckOutcomes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	useAliyunCaptchaTestSetup(t)

	tests := []struct {
		name           string
		query          string
		upstreamStatus int
		upstreamBody   string
		wantStatus     int
		wantMessageKey string
		wantCalls      int
	}{
		{
			name:           "missing param is refused without calling Aliyun",
			query:          "",
			upstreamStatus: http.StatusOK,
			upstreamBody:   `{"Success":true,"Result":{"VerifyResult":true,"VerifyCode":"T001"}}`,
			wantStatus:     http.StatusOK,
			wantMessageKey: "Aliyun Captcha token is empty",
			wantCalls:      0,
		},
		{
			name:           "accepted param",
			query:          "?captcha=param",
			upstreamStatus: http.StatusOK,
			upstreamBody:   `{"Success":true,"Code":"Success","Result":{"VerifyResult":true,"VerifyCode":"T001"}}`,
			wantStatus:     http.StatusNoContent,
			wantCalls:      1,
		},
		{
			name:           "a response without Success is judged by VerifyResult",
			query:          "?captcha=param",
			upstreamStatus: http.StatusOK,
			upstreamBody:   `{"Result":{"VerifyResult":true,"VerifyCode":"T001"}}`,
			wantStatus:     http.StatusNoContent,
			wantCalls:      1,
		},
		{
			name:           "rejected param",
			query:          "?captcha=param",
			upstreamStatus: http.StatusOK,
			upstreamBody:   `{"Success":true,"Code":"Success","Result":{"VerifyResult":false,"VerifyCode":"F008"}}`,
			wantStatus:     http.StatusOK,
			wantMessageKey: "Aliyun Captcha verification failed, please refresh and try again!",
			wantCalls:      1,
		},
		{
			name:           "an API error fails closed",
			query:          "?captcha=param",
			upstreamStatus: http.StatusForbidden,
			upstreamBody:   `{"Code":"Forbidden.RAMUserAccessDenied","Message":"Ram user has no permission"}`,
			wantStatus:     http.StatusOK,
			wantMessageKey: "Aliyun Captcha service is unavailable, please try again later",
			wantCalls:      1,
		},
		{
			name:           "a successful call that reports failure fails closed",
			query:          "?captcha=param",
			upstreamStatus: http.StatusOK,
			upstreamBody:   `{"Success":false,"Code":"InternalError","Message":"internal error"}`,
			wantStatus:     http.StatusOK,
			wantMessageKey: "Aliyun Captcha service is unavailable, please try again later",
			wantCalls:      1,
		},
		{
			name:           "an unreadable response fails closed",
			query:          "?captcha=param",
			upstreamStatus: http.StatusOK,
			upstreamBody:   `<html>gateway error</html>`,
			wantStatus:     http.StatusOK,
			wantMessageKey: "Aliyun Captcha service is unavailable, please try again later",
			wantCalls:      1,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			calls := 0
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tt.upstreamStatus)
				_, _ = w.Write([]byte(tt.upstreamBody))
			}))
			defer server.Close()
			aliyunCaptchaEndpoints["cn"] = server.URL

			recorder := performAliyunCaptchaRequest(newAliyunCaptchaTestRouter(), tt.query)

			assert.Equal(t, tt.wantStatus, recorder.Code)
			assert.Equal(t, tt.wantCalls, calls)
			if tt.wantMessageKey == "" {
				return
			}
			var body captchaCheckErrorBody
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &body))
			assert.False(t, body.Success)
			assert.Equal(t, tt.wantMessageKey, body.MessageKey)
			assert.Equal(t, tt.wantMessageKey, body.Message, "API callers read the English message")
		})
	}
}

func TestAliyunCaptchaCheckFailsClosedWhenAliyunIsUnreachable(t *testing.T) {
	gin.SetMode(gin.TestMode)
	useAliyunCaptchaTestSetup(t)

	closedServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	closedServer.Close()
	aliyunCaptchaEndpoints["cn"] = closedServer.URL

	recorder := performAliyunCaptchaRequest(newAliyunCaptchaTestRouter(), "?captcha=param")

	var body captchaCheckErrorBody
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &body))
	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.False(t, body.Success)
	assert.Equal(t, "Aliyun Captcha service is unavailable, please try again later", body.MessageKey)
}

func TestAliyunCaptchaCheckDisabledSkipsVerification(t *testing.T) {
	gin.SetMode(gin.TestMode)
	useAliyunCaptchaTestSetup(t)
	common.AliyunCaptchaCheckEnabled = false

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("Aliyun must not be called while Aliyun Captcha is disabled")
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer server.Close()
	aliyunCaptchaEndpoints["cn"] = server.URL

	assert.Equal(t, http.StatusNoContent, performAliyunCaptchaRequest(newAliyunCaptchaTestRouter(), "").Code)
}

func TestNewAliyunCaptchaVerifierSelectsEndpointByRegion(t *testing.T) {
	useAliyunCaptchaTestSetup(t)

	tests := []struct {
		region       string
		wantEndpoint string
	}{
		{region: "cn", wantEndpoint: "https://captcha.cn-shanghai.aliyuncs.com"},
		{region: "sgp", wantEndpoint: "https://captcha.ap-southeast-1.aliyuncs.com"},
		{region: "unknown-region", wantEndpoint: "https://captcha.cn-shanghai.aliyuncs.com"},
	}
	for _, tt := range tests {
		t.Run(tt.region, func(t *testing.T) {
			common.AliyunCaptchaRegion = tt.region
			verifier := newAliyunCaptchaVerifier()
			assert.Equal(t, tt.wantEndpoint, verifier.endpoint)
			assert.Equal(t, "test-access-key-id", verifier.accessKeyID)
			assert.Equal(t, "test-access-key-secret", verifier.accessKeySecret)
			assert.Equal(t, "test-scene", verifier.sceneID)
		})
	}
}
