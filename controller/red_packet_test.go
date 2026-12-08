package controller

import (
	"bufio"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpdateSelfAvatarAndGetSelf(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupManageUserTestDB(t)
	user := model.User{
		Username:    "avatar-ctl-user",
		DisplayName: "Avatar Ctl",
		Status:      common.UserStatusEnabled,
		Role:        common.RoleCommonUser,
		AffCode:     "avatar-ctl-aff",
	}
	require.NoError(t, db.Create(&user).Error)

	// Update avatar via UpdateSelf
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/user/self", strings.NewReader(`{"avatar":"https://q1.qlogo.cn/g?b=qq&nk=10001&s=640"}`))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", user.Id)
	UpdateSelf(c)
	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Contains(t, recorder.Body.String(), `"success":true`)

	// GetSelf returns the updated avatar
	getRec := httptest.NewRecorder()
	gc, _ := gin.CreateTestContext(getRec)
	gc.Request = httptest.NewRequest(http.MethodGet, "/api/user/self", nil)
	gc.Set("id", user.Id)
	gc.Set("role", common.RoleCommonUser)
	GetSelf(gc)
	require.Equal(t, http.StatusOK, getRec.Code)
	var getResp struct {
		Success bool `json:"success"`
		Data    struct {
			Avatar string `json:"avatar"`
		} `json:"data"`
	}
	require.NoError(t, common.UnmarshalJsonStr(getRec.Body.String(), &getResp))
	assert.True(t, getResp.Success)
	assert.Equal(t, "https://q1.qlogo.cn/g?b=qq&nk=10001&s=640", getResp.Data.Avatar)
}

func TestUpdateSelfDisplayName(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupManageUserTestDB(t)
	user := model.User{
		Username:    "nick-ctl-user",
		DisplayName: "Nick Ctl",
		Status:      common.UserStatusEnabled,
		Role:        common.RoleCommonUser,
		AffCode:     "nick-ctl-aff",
	}
	require.NoError(t, db.Create(&user).Error)

	put := func(body string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPut, "/api/user/self", strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("id", user.Id)
		UpdateSelf(c)
		return recorder
	}

	recorder := put(`{"display_name":"  Alice Renamed  "}`)
	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Contains(t, recorder.Body.String(), `"success":true`)
	var saved model.User
	require.NoError(t, db.Select("display_name").First(&saved, user.Id).Error)
	assert.Equal(t, "Alice Renamed", saved.DisplayName)

	// An empty display name falls back to the username instead of blanking it.
	require.Equal(t, http.StatusOK, put(`{"display_name":"   "}`).Code)
	require.NoError(t, db.Select("display_name").First(&saved, user.Id).Error)
	assert.Equal(t, "nick-ctl-user", saved.DisplayName)

	// Oversized or control-character names are rejected and leave the row untouched.
	for _, body := range []string{`{"display_name":"123456789012345678901"}`, `{"display_name":"line\nbreak"}`} {
		assert.NotContains(t, put(body).Body.String(), `"success":true`)
	}
	require.NoError(t, db.Select("display_name").First(&saved, user.Id).Error)
	assert.Equal(t, "nick-ctl-user", saved.DisplayName)
}

func TestCreateRedPacketSendsQQBotHTTPNotification(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.RedPacket{}, &model.RedPacketClaim{}, &model.Option{}))
	model.InitOptionMap()
	service.InitHttpClient()

	prevGeneral := *operation_setting.GetGeneralSetting()
	prevQuotaPerUnit := common.QuotaPerUnit
	common.OptionMapRWMutex.Lock()
	gs := operation_setting.GetGeneralSetting()
	gs.QuotaDisplayType = operation_setting.QuotaDisplayTypeCustom
	gs.CustomCurrencySymbol = "🍥"
	gs.CustomCurrencyExchangeRate = 100
	common.QuotaPerUnit = 500000
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		*operation_setting.GetGeneralSetting() = prevGeneral
		common.QuotaPerUnit = prevQuotaPerUnit
		common.OptionMapRWMutex.Unlock()
		_ = model.UpdateOption("red_packet_setting.webhook_enabled", "false")
		_ = model.UpdateOption("red_packet_setting.webhook_url", "")
		_ = model.UpdateOption("red_packet_setting.webhook_token", "")
		_ = model.UpdateOption("red_packet_setting.webhook_body_template", "")
	})

	var mu sync.Mutex
	var receivedBody string
	var receivedAuth string
	done := make(chan struct{}, 1)

	botServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(done)
		buf := make([]byte, 4096)
		n, _ := r.Body.Read(buf)
		mu.Lock()
		receivedBody = string(buf[:n])
		receivedAuth = r.Header.Get("Authorization")
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ok","retcode":0}`))
	}))
	defer botServer.Close()

	require.NoError(t, model.UpdateOption("red_packet_setting.enabled", "true"))
	require.NoError(t, model.UpdateOption("red_packet_setting.min_amount", "600"))
	require.NoError(t, model.UpdateOption("red_packet_setting.daily_limit", "1"))
	require.NoError(t, model.UpdateOption("red_packet_setting.webhook_enabled", "true"))
	require.NoError(t, model.UpdateOption("red_packet_setting.webhook_url", botServer.URL+"/send_group_msg"))
	require.NoError(t, model.UpdateOption("red_packet_setting.webhook_method", "POST"))
	require.NoError(t, model.UpdateOption("red_packet_setting.webhook_token", "qq-bot-secret"))
	require.NoError(t, model.UpdateOption("red_packet_setting.webhook_body_template", `{"group_id":123456,"message":"{{sender_name}} sent {{formatted_amount}} ({{count}}): {{greeting}}"}`))

	sender := model.User{
		Username:    "qqsender",
		DisplayName: `Alice "VIP"`,
		Status:      common.UserStatusEnabled,
		Role:        common.RoleCommonUser,
		AffCode:     "qqsender-aff",
		Quota:       5000000,
	}
	require.NoError(t, db.Create(&sender).Error)

	// 🍥600 -> 3,000,000 quota units
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/user/red-packets", strings.NewReader(`{"total_quota":3000000,"total_count":5,"type":"random","greeting":"Line1\nLine2"}`))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", sender.Id)
	CreateRedPacket(c)

	require.Equal(t, http.StatusOK, rec.Code)
	assert.Contains(t, rec.Body.String(), `"success":true`)

	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for red packet QQ bot HTTP webhook")
	}

	mu.Lock()
	body := receivedBody
	authHeader := receivedAuth
	mu.Unlock()

	assert.Equal(t, "Bearer qq-bot-secret", authHeader)
	var parsed map[string]any
	require.NoError(t, common.UnmarshalJsonStr(body, &parsed))
	assert.Equal(t, float64(123456), parsed["group_id"])
	assert.Equal(t, "Alice \"VIP\" sent 🍥600 (5): Line1\nLine2", parsed["message"])
}

func startTestSMTPReceiver(t *testing.T) (host string, port int, waitForEmail func() (rcpt string, raw string)) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = listener.Close() })

	type capturedMail struct {
		rcpt string
		raw  string
	}
	ch := make(chan capturedMail, 4)

	go func() {
		for {
			conn, acceptErr := listener.Accept()
			if acceptErr != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				reader := bufio.NewReader(c)
				writeLine := func(line string) {
					_, _ = c.Write([]byte(line + "\r\n"))
				}
				writeLine("220 localhost ESMTP")
				var rcpt string
				for {
					line, readErr := reader.ReadString('\n')
					if readErr != nil {
						return
					}
					trimmed := strings.TrimRight(line, "\r\n")
					upper := strings.ToUpper(trimmed)
					switch {
					case strings.HasPrefix(upper, "EHLO"), strings.HasPrefix(upper, "HELO"):
						writeLine("250-localhost")
						writeLine("250 8BITMIME")
					case strings.HasPrefix(upper, "MAIL FROM:"):
						writeLine("250 OK")
					case strings.HasPrefix(upper, "RCPT TO:"):
						rcpt = strings.TrimSpace(trimmed[len("RCPT TO:"):])
						writeLine("250 OK")
					case upper == "DATA":
						writeLine("354 End data with <CR><LF>.<CR><LF>")
						var body strings.Builder
						for {
							dataLine, dataErr := reader.ReadString('\n')
							if dataErr != nil {
								return
							}
							if strings.TrimRight(dataLine, "\r\n") == "." {
								break
							}
							body.WriteString(dataLine)
						}
						ch <- capturedMail{rcpt: rcpt, raw: body.String()}
						writeLine("250 Queued")
					case upper == "QUIT":
						writeLine("221 Bye")
						return
					default:
						writeLine("250 OK")
					}
				}
			}(conn)
		}
	}()

	addr := listener.Addr().(*net.TCPAddr)
	return "127.0.0.1", addr.Port, func() (string, string) {
		select {
		case mail := <-ch:
			return mail.rcpt, mail.raw
		case <-time.After(4 * time.Second):
			t.Fatal("timed out waiting for subscriber red packet email")
			return "", ""
		}
	}
}

func TestRedPacketSubscriptionAndSubscriberEmailDispatch(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.RedPacket{}, &model.RedPacketClaim{}, &model.Option{}))
	model.InitOptionMap()
	service.InitHttpClient()

	prevGeneral := *operation_setting.GetGeneralSetting()
	prevQuotaPerUnit := common.QuotaPerUnit
	prevSMTPServer, prevSMTPPort := common.SMTPServer, common.SMTPPort
	prevSMTPAccount, prevSMTPFrom, prevSMTPToken := common.SMTPAccount, common.SMTPFrom, common.SMTPToken
	prevSSL, prevTLS := common.SMTPSSLEnabled, common.SMTPStartTLSEnabled

	smtpHost, smtpPort, waitEmail := startTestSMTPReceiver(t)
	common.SMTPServer, common.SMTPPort = smtpHost, smtpPort
	common.SMTPAccount, common.SMTPFrom, common.SMTPToken = "", "noreply@example.com", ""
	common.SMTPSSLEnabled, common.SMTPStartTLSEnabled = false, false

	common.OptionMapRWMutex.Lock()
	gs := operation_setting.GetGeneralSetting()
	gs.QuotaDisplayType = operation_setting.QuotaDisplayTypeCustom
	gs.CustomCurrencySymbol = "🍥"
	gs.CustomCurrencyExchangeRate = 100
	common.QuotaPerUnit = 500000
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		*operation_setting.GetGeneralSetting() = prevGeneral
		common.QuotaPerUnit = prevQuotaPerUnit
		common.OptionMapRWMutex.Unlock()
		common.SMTPServer, common.SMTPPort = prevSMTPServer, prevSMTPPort
		common.SMTPAccount, common.SMTPFrom, common.SMTPToken = prevSMTPAccount, prevSMTPFrom, prevSMTPToken
		common.SMTPSSLEnabled, common.SMTPStartTLSEnabled = prevSSL, prevTLS
		_ = model.UpdateOption("red_packet_setting.webhook_enabled", "false")
	})

	require.NoError(t, model.UpdateOption("red_packet_setting.enabled", "true"))
	require.NoError(t, model.UpdateOption("red_packet_setting.min_amount", "600"))
	require.NoError(t, model.UpdateOption("red_packet_setting.max_amount", "6000"))
	require.NoError(t, model.UpdateOption("red_packet_setting.daily_limit", "1"))
	require.NoError(t, model.UpdateOption("red_packet_setting.webhook_enabled", "false"))

	noEmailUser := model.User{Username: "nomail", Status: common.UserStatusEnabled, AffCode: "nomail-aff"}
	subscriber := model.User{Username: "subuser", DisplayName: "Sub", Email: "watcher@example.com", Status: common.UserStatusEnabled, AffCode: "sub-aff"}
	sender := model.User{Username: "mailsender", DisplayName: "Boss", Email: "boss@example.com", Status: common.UserStatusEnabled, Role: common.RoleAdminUser, AffCode: "mailsender-aff", Quota: 5000000}
	for _, u := range []*model.User{&noEmailUser, &subscriber, &sender} {
		require.NoError(t, db.Create(u).Error)
	}

	// User without bound email cannot subscribe
	rec0 := httptest.NewRecorder()
	c0, _ := gin.CreateTestContext(rec0)
	c0.Request = httptest.NewRequest(http.MethodPut, "/api/user/red-packets/subscription", strings.NewReader(`{"subscribed":true}`))
	c0.Request.Header.Set("Content-Type", "application/json")
	c0.Set("id", noEmailUser.Id)
	UpdateRedPacketSubscription(c0)
	require.Equal(t, http.StatusOK, rec0.Code)
	assert.Contains(t, rec0.Body.String(), `"success":false`)

	// User with email subscribes cleanly
	rec1 := httptest.NewRecorder()
	c1, _ := gin.CreateTestContext(rec1)
	c1.Request = httptest.NewRequest(http.MethodPut, "/api/user/red-packets/subscription", strings.NewReader(`{"subscribed":true}`))
	c1.Request.Header.Set("Content-Type", "application/json")
	c1.Set("id", subscriber.Id)
	UpdateRedPacketSubscription(c1)
	require.Equal(t, http.StatusOK, rec1.Code)
	assert.Contains(t, rec1.Body.String(), `"subscribed":true`)

	// Creating a red packet sends an email to subscribed users
	rec2 := httptest.NewRecorder()
	c2, _ := gin.CreateTestContext(rec2)
	c2.Request = httptest.NewRequest(http.MethodPost, "/api/user/red-packets", strings.NewReader(`{"total_quota":3000000,"total_count":5,"type":"random","greeting":"Grab fast!"}`))
	c2.Request.Header.Set("Content-Type", "application/json")
	c2.Set("id", sender.Id)
	CreateRedPacket(c2)
	require.Equal(t, http.StatusOK, rec2.Code)
	assert.Contains(t, rec2.Body.String(), `"success":true`)

	rcpt, raw := waitEmail()
	assert.Contains(t, rcpt, "watcher@example.com")
	assert.Contains(t, raw, "Boss")
	assert.Contains(t, raw, "Grab fast!")

	// Sender/admin cancels and refunds via API, then deletes finished record
	var createResp struct {
		Data model.RedPacket `json:"data"`
	}
	require.NoError(t, common.UnmarshalJsonStr(rec2.Body.String(), &createResp))

	rec3 := httptest.NewRecorder()
	c3, _ := gin.CreateTestContext(rec3)
	c3.Request = httptest.NewRequest(http.MethodPost, "/api/user/red-packets/"+createResp.Data.Code+"/cancel", strings.NewReader(`{"release_daily_slot":true}`))
	c3.Request.Header.Set("Content-Type", "application/json")
	c3.Params = gin.Params{{Key: "code", Value: createResp.Data.Code}}
	c3.Set("id", sender.Id)
	c3.Set("role", common.RoleAdminUser)
	CancelRedPacket(c3)
	require.Equal(t, http.StatusOK, rec3.Code)
	assert.Contains(t, rec3.Body.String(), `"status":"cancelled"`)
	assert.Contains(t, rec3.Body.String(), `"refunded_quota":3000000`)
}
