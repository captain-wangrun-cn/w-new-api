package console_setting

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/url"
	"os"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// GetUpstreamQuotaConnection reads a consistent copy under the option update lock.
func GetUpstreamQuotaConnection() (baseURL, encryptedKey string, seconds int) {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	return consoleSetting.UpstreamQuotaBaseURL, consoleSetting.UpstreamQuotaAPIKey, consoleSetting.UpstreamQuotaRefreshSeconds
}

func NormalizeUpstreamQuotaConnection(key, value string) (string, error) {
	value = strings.TrimSpace(value)
	switch key {
	case "console_setting.upstream_quota_base_url":
		value = strings.TrimRight(value, "/")
		if value == "" {
			return value, nil
		}
		u, err := url.Parse(value)
		if err != nil || len(value) > 2048 || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || strings.Contains(value, "#") || u.Path != "" || (u.Scheme != "http" && u.Scheme != "https") {
			return "", common.NewMessage("CPA address must be an HTTP or HTTPS origin without a path or credentials")
		}
	case "console_setting.upstream_quota_refresh_seconds":
		seconds, err := strconv.Atoi(value)
		if err != nil || seconds < 60 || seconds > 3600 {
			return "", common.NewMessage("Quota refresh interval must be between 60 and 3600 seconds")
		}
		value = strconv.Itoa(seconds)
	case "console_setting.upstream_quota_api_key":
		if value == "" || len(value) > 4096 || strings.ContainsFunc(value, func(r rune) bool { return r < 0x20 || r == 0x7f }) {
			return "", common.NewMessage("CPA management key must be a non-empty single-line value of at most 4096 bytes")
		}
		gcm, err := quotaKeyCipher()
		if err != nil {
			return "", err
		}
		nonce := make([]byte, gcm.NonceSize())
		if _, err := rand.Read(nonce); err != nil {
			return "", common.NewMessage("Unable to encrypt CPA management key")
		}
		sealed := gcm.Seal(nonce, nonce, []byte(value), []byte(key))
		value = "v1:" + base64.StdEncoding.EncodeToString(sealed)
	}
	return value, nil
}

func quotaKeyCipher() (cipher.AEAD, error) {
	if os.Getenv("CRYPTO_SECRET") == "" && os.Getenv("SESSION_SECRET") == "" {
		return nil, common.NewMessage("Set a persistent CRYPTO_SECRET or SESSION_SECRET before saving the CPA management key")
	}
	key := sha256.Sum256([]byte("new-api:upstream-quota:" + common.CryptoSecret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func DecryptUpstreamQuotaKey(value string) (string, error) {
	gcm, err := quotaKeyCipher()
	if err != nil {
		return "", err
	}
	encoded, ok := strings.CutPrefix(value, "v1:")
	data, decodeErr := base64.StdEncoding.DecodeString(encoded)
	if !ok || decodeErr != nil || len(data) < gcm.NonceSize()+gcm.Overhead() {
		return "", errors.New("invalid encrypted CPA management key")
	}
	plain, err := gcm.Open(nil, data[:gcm.NonceSize()], data[gcm.NonceSize():], []byte("console_setting.upstream_quota_api_key"))
	if err != nil {
		return "", errors.New("unable to decrypt CPA management key")
	}
	defer clear(plain)
	return string(plain), nil
}
