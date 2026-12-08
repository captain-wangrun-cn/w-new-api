package service

import (
	"bytes"
	"context"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
)

const redPacketWebhookTimeout = 10 * time.Second

// RedPacketNotifyEvent describes a red packet creation event dispatched to the configured HTTP endpoint.
type RedPacketNotifyEvent struct {
	Event             string `json:"event"`
	Id                int    `json:"id"`
	Code              string `json:"code"`
	SenderId          int    `json:"sender_id"`
	SenderUsername    string `json:"sender_username"`
	SenderDisplayName string `json:"sender_display_name"`
	SenderName        string `json:"sender_name"`
	SenderAvatar      string `json:"sender_avatar"`
	TotalQuota        int64  `json:"total_quota"`
	Amount            string `json:"amount"`
	FormattedAmount   string `json:"formatted_amount"`
	CurrencySymbol    string `json:"currency_symbol"`
	Count             int    `json:"total_count"`
	Type              string `json:"type"`
	TypeLabel         string `json:"type_label"`
	Greeting          string `json:"greeting"`
	PacketDate        string `json:"packet_date"`
	Link              string `json:"link"`
	Message           string `json:"message"`
	CreatedAt         int64  `json:"created_at"`
}

func BuildRedPacketLink(code string) string {
	path := "/wallet?red_packet=" + url.QueryEscape(code)
	common.OptionMapRWMutex.RLock()
	serverAddr := strings.TrimRight(strings.TrimSpace(system_setting.ServerAddress), "/")
	common.OptionMapRWMutex.RUnlock()
	if serverAddr == "" {
		return path
	}
	return serverAddr + path
}

func BuildRedPacketNotifyEvent(
	eventName string,
	id int,
	code string,
	senderId int,
	senderUsername string,
	senderDisplayName string,
	senderAvatar string,
	totalQuota int64,
	totalCount int,
	packetType string,
	greeting string,
	packetDate string,
	createdAt int64,
) RedPacketNotifyEvent {
	senderName := strings.TrimSpace(senderDisplayName)
	if senderName == "" {
		senderName = senderUsername
	}
	amount, symbol, formattedAmount := operation_setting.FormatRedPacketAmount(totalQuota)
	typeLabel := "拼手气红包"
	if packetType == "fixed" {
		typeLabel = "普通红包"
	}
	link := BuildRedPacketLink(code)
	displayGreeting := strings.TrimSpace(greeting)
	if displayGreeting == "" {
		displayGreeting = "恭喜发财，大吉大利"
	}
	message := fmt.Sprintf("🧧 %s 发了一个 %s 的%s（共 %d 份）！\n祝福语：%s\n点击领取：%s", senderName, formattedAmount, typeLabel, totalCount, displayGreeting, link)

	return RedPacketNotifyEvent{
		Event:             eventName,
		Id:                id,
		Code:              code,
		SenderId:          senderId,
		SenderUsername:    senderUsername,
		SenderDisplayName: senderDisplayName,
		SenderName:        senderName,
		SenderAvatar:      senderAvatar,
		TotalQuota:        totalQuota,
		Amount:            amount,
		FormattedAmount:   formattedAmount,
		CurrencySymbol:    symbol,
		Count:             totalCount,
		Type:              packetType,
		TypeLabel:         typeLabel,
		Greeting:          displayGreeting,
		PacketDate:        packetDate,
		Link:              link,
		Message:           message,
		CreatedAt:         createdAt,
	}
}

// SendRedPacketWebhookNotify dispatches an HTTP request for a red packet event.
// Uses GetHttpClient because the webhook URL is operator-configured and frequently
// targets a local/LAN QQ bot service (e.g. OneBot / NapCat / Lagrange).
func SendRedPacketWebhookNotify(event RedPacketNotifyEvent) error {
	setting := operation_setting.GetRedPacketSetting()
	if !setting.WebhookEnabled {
		return nil
	}
	return sendRedPacketWebhookWithSetting(setting, event)
}

// SendTestRedPacketWebhook immediately dispatches a test request using the current saved settings.
func SendTestRedPacketWebhook(senderId int, username string, displayName string, avatar string) error {
	setting := operation_setting.GetRedPacketSetting()
	if strings.TrimSpace(setting.WebhookURL) == "" {
		return common.NewMessage("Webhook URL cannot be empty")
	}
	minQuota := operation_setting.RedPacketMinQuota()
	event := BuildRedPacketNotifyEvent(
		"red_packet.test",
		0,
		"test-red-packet",
		senderId,
		username,
		displayName,
		avatar,
		minQuota,
		10,
		"random",
		"测试红包通知（不会扣除余额）",
		time.Now().Format("2006-01-02"),
		time.Now().Unix(),
	)
	return sendRedPacketWebhookWithSetting(setting, event)
}

// SendRedPacketEmailNotifications sends an email to every enabled user who subscribed to red packet alerts.
func SendRedPacketEmailNotifications(event RedPacketNotifyEvent) error {
	if common.SMTPServer == "" && common.SMTPAccount == "" {
		return nil
	}
	subscribers, err := model.GetRedPacketSubscribers()
	if err != nil {
		return err
	}
	if len(subscribers) == 0 {
		return nil
	}

	siteName := strings.TrimSpace(common.SystemName)
	if siteName == "" {
		siteName = "New API"
	}
	subject := fmt.Sprintf("🧧 [%s] %s 发了一个 %s 的余额红包", siteName, event.SenderName, event.FormattedAmount)
	body := buildRedPacketEmailHTML(siteName, event)

	seen := make(map[string]struct{}, len(subscribers))
	recipients := make([]string, 0, len(subscribers))
	for i := range subscribers {
		email := strings.TrimSpace(subscribers[i].Email)
		if email == "" {
			email = strings.TrimSpace(subscribers[i].GetSetting().NotificationEmail)
		}
		if email == "" || !strings.Contains(email, "@") {
			continue
		}
		key := strings.ToLower(email)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		recipients = append(recipients, email)
	}
	if len(recipients) == 0 {
		return nil
	}

	workerCount := min(len(recipients), 3)
	jobs := make(chan string, len(recipients))
	for _, r := range recipients {
		jobs <- r
	}
	close(jobs)

	var wg sync.WaitGroup
	for range workerCount {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for recipient := range jobs {
				if sendErr := common.SendEmail(subject, recipient, body); sendErr != nil {
					common.SysError(common.LogText("failed to send red packet email notification to %s: %s", recipient, sendErr.Error()))
				}
			}
		}()
	}
	wg.Wait()
	return nil
}

func buildRedPacketEmailHTML(siteName string, event RedPacketNotifyEvent) string {
	safeSite := html.EscapeString(siteName)
	safeSender := html.EscapeString(event.SenderName)
	safeAmount := html.EscapeString(event.FormattedAmount)
	safeType := html.EscapeString(event.TypeLabel)
	safeGreeting := html.EscapeString(event.Greeting)
	safeLink := html.EscapeString(event.Link)
	return fmt.Sprintf(`<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #18181b; background: #ffffff; border: 1px solid #e4e4e7; border-radius: 12px;">
  <h2 style="margin: 0 0 12px; font-size: 18px; color: #b91c1c;">🧧 %s · 余额红包通知</h2>
  <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6;">
    <strong>%s</strong> 发出了一个 <strong>%s</strong> 的<strong>%s</strong>（共 %d 份）。
  </p>
  <div style="padding: 12px 16px; margin: 0 0 20px; background: #fafafa; border-radius: 8px; border: 1px solid #f4f4f5; font-size: 14px; color: #52525b;">
    祝福语：%s
  </div>
  <a href="%s" style="display: inline-block; padding: 10px 18px; background: #dc2626; color: #ffffff; text-decoration: none; border-radius: 8px; font-size: 14px; font-weight: 600;">前往领取红包</a>
  <p style="margin: 20px 0 0; font-size: 12px; color: #71717a;">
    如不想继续接收此类邮件通知，可在钱包的「余额红包」面板中随时关闭订阅。
  </p>
</div>`, safeSite, safeSender, safeAmount, safeType, event.Count, safeGreeting, safeLink)
}

func sendRedPacketWebhookWithSetting(setting operation_setting.RedPacketSetting, event RedPacketNotifyEvent) error {
	targetURL := strings.TrimSpace(setting.WebhookURL)
	if targetURL == "" {
		return nil
	}
	parsed, err := url.ParseRequestURI(targetURL)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return common.NewMessage("Webhook URL must start with http:// or https://")
	}

	method := strings.ToUpper(strings.TrimSpace(setting.WebhookMethod))
	if method != http.MethodGet {
		method = http.MethodPost
	}

	ctx, cancel := context.WithTimeout(context.Background(), redPacketWebhookTimeout)
	defer cancel()

	var req *http.Request
	var bodyBytes []byte
	if method == http.MethodGet {
		q := parsed.Query()
		q.Set("event", event.Event)
		q.Set("code", event.Code)
		q.Set("sender_id", strconv.Itoa(event.SenderId))
		q.Set("sender_name", event.SenderName)
		q.Set("sender_username", event.SenderUsername)
		q.Set("amount", event.Amount)
		q.Set("formatted_amount", event.FormattedAmount)
		q.Set("count", strconv.Itoa(event.Count))
		q.Set("type", event.Type)
		q.Set("greeting", event.Greeting)
		q.Set("link", event.Link)
		q.Set("message", event.Message)
		parsed.RawQuery = q.Encode()
		req, err = http.NewRequestWithContext(ctx, http.MethodGet, parsed.String(), nil)
		if err != nil {
			return fmt.Errorf("failed to build red packet webhook request: %w", err)
		}
	} else {
		if tmpl := strings.TrimSpace(setting.WebhookBodyTemplate); tmpl != "" {
			rendered := operation_setting.RenderRedPacketTemplate(tmpl, map[string]string{
				"event":               event.Event,
				"code":                event.Code,
				"sender_username":     event.SenderUsername,
				"sender_display_name": event.SenderDisplayName,
				"sender_name":         event.SenderName,
				"sender_avatar":       event.SenderAvatar,
				"amount":              event.Amount,
				"formatted_amount":    event.FormattedAmount,
				"currency_symbol":     event.CurrencySymbol,
				"type":                event.Type,
				"type_label":          event.TypeLabel,
				"greeting":            event.Greeting,
				"packet_date":         event.PacketDate,
				"link":                event.Link,
				"message":             event.Message,
			}, map[string]int64{
				"id":          int64(event.Id),
				"sender_id":   int64(event.SenderId),
				"total_quota": event.TotalQuota,
				"count":       int64(event.Count),
				"created_at":  event.CreatedAt,
			})
			bodyBytes = []byte(rendered)
		} else {
			bodyBytes, err = common.Marshal(event)
			if err != nil {
				return fmt.Errorf("failed to marshal red packet webhook payload: %w", err)
			}
		}
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(bodyBytes))
		if err != nil {
			return fmt.Errorf("failed to build red packet webhook request: %w", err)
		}
		req.Header.Set("Content-Type", "application/json")
	}

	req.Header.Set("User-Agent", "new-api-red-packet-webhook/1.0")
	if token := strings.TrimSpace(setting.WebhookToken); token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
		if len(bodyBytes) > 0 {
			req.Header.Set("X-Webhook-Signature", generateSignature(token, bodyBytes))
		}
	}

	client := GetHttpClient()
	if client == nil {
		client = &http.Client{Timeout: redPacketWebhookTimeout}
	}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("failed to send red packet webhook request: %w", err)
	}
	defer resp.Body.Close()

	respSnippet, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("red packet webhook returned status %d: %s", resp.StatusCode, strings.TrimSpace(string(respSnippet)))
	}
	return nil
}
