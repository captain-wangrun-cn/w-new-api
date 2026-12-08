package middleware

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

// Aliyun Captcha 2.0 has no shared secret to check the client param against:
// the param is forwarded to the VerifyIntelligentCaptcha OpenAPI, which
// authenticates the call with the AccessKey and an ACS3-HMAC-SHA256 signature.
const (
	aliyunCaptchaAction     = "VerifyIntelligentCaptcha"
	aliyunCaptchaAPIVersion = "2023-03-05"
)

// The region of the instance prefix decides which endpoint accepts a verification.
var aliyunCaptchaEndpoints = map[string]string{
	"cn":  "https://captcha.cn-shanghai.aliyuncs.com",
	"sgp": "https://captcha.ap-southeast-1.aliyuncs.com",
}

// A verification that hangs would hold the login request open, so bound it.
var aliyunCaptchaClient = &http.Client{Timeout: 10 * time.Second}

type aliyunCaptchaVerifier struct {
	endpoint        string
	accessKeyID     string
	accessKeySecret string
	sceneID         string
}

type aliyunCaptchaVerifyResponse struct {
	// Success is a pointer so that a response without the field is judged by VerifyResult alone.
	Success *bool  `json:"Success"`
	Code    string `json:"Code"`
	Message string `json:"Message"`
	Result  struct {
		VerifyResult bool   `json:"VerifyResult"`
		VerifyCode   string `json:"VerifyCode"`
	} `json:"Result"`
}

// AliyunCaptchaCheck verifies the Aliyun Captcha 2.0 param that the client
// sends in the captcha query parameter. It guards the same routes as
// TurnstileCheck; only one of the two providers can be enabled at a time.
func AliyunCaptchaCheck() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !common.AliyunCaptchaCheckEnabled {
			c.Next()
			return
		}
		captchaVerifyParam := c.Query("captcha")
		if captchaVerifyParam == "" {
			common.ApiErrorT(c, "Aliyun Captcha token is empty")
			c.Abort()
			return
		}
		passed, verifyCode, err := newAliyunCaptchaVerifier().verify(c.Request.Context(), captchaVerifyParam)
		if err != nil {
			// Fail closed, like TurnstileCheck: a param that cannot be verified does not let the request through.
			common.SysError(common.LogText("Aliyun Captcha verification request failed: %v", err))
			common.ApiErrorT(c, "Aliyun Captcha service is unavailable, please try again later")
			c.Abort()
			return
		}
		if !passed {
			common.SysLog(common.LogText("Aliyun Captcha rejected a verification: %s", verifyCode))
			common.ApiErrorT(c, "Aliyun Captcha verification failed, please refresh and try again!")
			c.Abort()
			return
		}
		c.Next()
	}
}

func newAliyunCaptchaVerifier() aliyunCaptchaVerifier {
	endpoint := aliyunCaptchaEndpoints[common.AliyunCaptchaRegion]
	if endpoint == "" {
		endpoint = aliyunCaptchaEndpoints["cn"]
	}
	return aliyunCaptchaVerifier{
		endpoint:        endpoint,
		accessKeyID:     common.AliyunCaptchaAccessKeyId,
		accessKeySecret: common.AliyunCaptchaAccessKeySecret,
		sceneID:         common.AliyunCaptchaSceneId,
	}
}

// verify reports whether Aliyun accepts captchaVerifyParam, along with the
// VerifyCode that explains the outcome. An error means the call itself failed
// and nothing is known about the param.
func (v aliyunCaptchaVerifier) verify(ctx context.Context, captchaVerifyParam string) (passed bool, verifyCode string, err error) {
	nonce := make([]byte, 16)
	if _, err = rand.Read(nonce); err != nil {
		return false, "", err
	}
	request, err := newAliyunCaptchaVerifyRequest(ctx, v.endpoint, v.accessKeyID, v.accessKeySecret, v.sceneID, captchaVerifyParam, time.Now(), hex.EncodeToString(nonce))
	if err != nil {
		return false, "", err
	}
	response, err := aliyunCaptchaClient.Do(request)
	if err != nil {
		return false, "", err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, 64<<10))
	if err != nil {
		return false, "", err
	}
	var result aliyunCaptchaVerifyResponse
	if response.StatusCode != http.StatusOK {
		// The error body names the cause, such as Forbidden.RAMUserAccessDenied.
		_ = common.Unmarshal(body, &result)
		return false, result.Result.VerifyCode, fmt.Errorf("http %d code %s: %s", response.StatusCode, result.Code, truncateAliyunCaptchaMessage(result.Message))
	}
	if err = common.Unmarshal(body, &result); err != nil {
		return false, "", err
	}
	if result.Result.VerifyResult {
		return true, result.Result.VerifyCode, nil
	}
	if result.Success != nil && !*result.Success {
		return false, result.Result.VerifyCode, fmt.Errorf("code %s: %s", result.Code, truncateAliyunCaptchaMessage(result.Message))
	}
	return false, result.Result.VerifyCode, nil
}

func truncateAliyunCaptchaMessage(message string) string {
	runes := []rune(message)
	if len(runes) <= 200 {
		return message
	}
	return string(runes[:200])
}

// newAliyunCaptchaVerifyRequest builds the signed VerifyIntelligentCaptcha call
// for one captchaVerifyParam. now and nonce are parameters so that the
// signature is reproducible.
func newAliyunCaptchaVerifyRequest(ctx context.Context, endpoint, accessKeyID, accessKeySecret, sceneID, captchaVerifyParam string, now time.Time, nonce string) (*http.Request, error) {
	body := []byte(url.Values{
		"CaptchaVerifyParam": {captchaVerifyParam},
		"SceneId":            {sceneID},
	}.Encode())
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint+"/", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	request.Host = request.URL.Host
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	request.Header.Set("X-Acs-Action", aliyunCaptchaAction)
	request.Header.Set("X-Acs-Version", aliyunCaptchaAPIVersion)
	signAliyunOpenAPIRequest(request, body, accessKeyID, accessKeySecret, now, nonce)
	return request, nil
}

// signAliyunOpenAPIRequest adds the V3 signature of request to request. body
// is the payload request carries. The host, content-type and x-acs-* headers
// are signed, so the caller sets the action and version headers first. The path
// and query must already be canonical: VerifyIntelligentCaptcha sends its
// parameters as form data and keeps the query empty.
// Reference: https://help.aliyun.com/zh/sdk/product-overview/v3-request-structure-and-signature
func signAliyunOpenAPIRequest(request *http.Request, body []byte, accessKeyID, accessKeySecret string, now time.Time, nonce string) {
	payloadHash := sha256.Sum256(body)
	payloadHashHex := hex.EncodeToString(payloadHash[:])
	request.Header.Set("X-Acs-Date", now.UTC().Format("2006-01-02T15:04:05Z"))
	request.Header.Set("X-Acs-Signature-Nonce", nonce)
	request.Header.Set("X-Acs-Content-Sha256", payloadHashHex)

	host := request.Host
	if host == "" {
		host = request.URL.Host
	}
	type signedHeader struct{ name, value string }
	headers := []signedHeader{{"host", host}}
	for name, values := range request.Header {
		lower := strings.ToLower(name)
		if lower != "content-type" && !strings.HasPrefix(lower, "x-acs-") {
			continue
		}
		headers = append(headers, signedHeader{lower, values[0]})
	}
	slices.SortFunc(headers, func(a, b signedHeader) int { return strings.Compare(a.name, b.name) })

	var canonicalHeaders strings.Builder
	names := make([]string, 0, len(headers))
	for _, header := range headers {
		canonicalHeaders.WriteString(header.name)
		canonicalHeaders.WriteByte(':')
		canonicalHeaders.WriteString(strings.TrimSpace(header.value))
		canonicalHeaders.WriteByte('\n')
		names = append(names, header.name)
	}
	path := request.URL.EscapedPath()
	if path == "" {
		path = "/"
	}
	canonicalRequest := strings.Join([]string{
		request.Method,
		path,
		request.URL.RawQuery,
		canonicalHeaders.String(),
		strings.Join(names, ";"),
		payloadHashHex,
	}, "\n")

	// The string to sign carries the canonical request hash as hex text, not as raw bytes.
	hashedCanonicalRequest := sha256.Sum256([]byte(canonicalRequest))
	mac := hmac.New(sha256.New, []byte(accessKeySecret))
	mac.Write([]byte("ACS3-HMAC-SHA256\n" + hex.EncodeToString(hashedCanonicalRequest[:])))
	request.Header.Set("Authorization", fmt.Sprintf("ACS3-HMAC-SHA256 Credential=%s,SignedHeaders=%s,Signature=%s",
		accessKeyID, strings.Join(names, ";"), hex.EncodeToString(mac.Sum(nil))))
}
