package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestInvitationRechargeDatabaseMatrix(t *testing.T) {
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
	previousOptions := common.OptionMap
	previousRegister, previousPassword, previousRequired := common.RegisterEnabled, common.PasswordRegisterEnabled, common.RegisterAffCodeRequired
	previousEmail, previousRedis, previousCache := common.EmailVerificationEnabled, common.RedisEnabled, common.MemoryCacheEnabled
	previousReward, previousUnit := common.InviterRechargeRewardPercent, common.QuotaPerUnit
	previousNewUser, previousInviter, previousInvitee := common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee
	previousToken := constant.GenerateDefaultToken
	previousPayment := *operation_setting.GetPaymentSetting()
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousMain, previousLog)
		common.OptionMap = previousOptions
		common.RegisterEnabled, common.PasswordRegisterEnabled, common.RegisterAffCodeRequired = previousRegister, previousPassword, previousRequired
		common.EmailVerificationEnabled, common.RedisEnabled, common.MemoryCacheEnabled = previousEmail, previousRedis, previousCache
		common.InviterRechargeRewardPercent, common.QuotaPerUnit = previousReward, previousUnit
		common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee = previousNewUser, previousInviter, previousInvitee
		constant.GenerateDefaultToken = previousToken
		*operation_setting.GetPaymentSetting() = previousPayment
	})
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db, _ := newAuditTestDatabase(t, dialect.kind, os.Getenv(dialect.env))
			connection, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, connection.Close()) })
			model.DB, model.LOG_DB = db, db
			common.SetDatabaseTypes(common.DatabaseType(dialect.kind), common.DatabaseType(dialect.kind))
			common.OptionMap = map[string]string{}
			common.RegisterEnabled, common.PasswordRegisterEnabled = true, true
			common.EmailVerificationEnabled, common.RedisEnabled, common.MemoryCacheEnabled = false, false, false
			common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee = 0, 0, 0
			constant.GenerateDefaultToken = false
			common.QuotaPerUnit = 500000
			payment := operation_setting.GetPaymentSetting()
			payment.ComplianceConfirmed = true
			payment.ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion
			require.NoError(t, db.AutoMigrate(&model.User{}, &model.Option{}, &model.TopUp{}, &model.Log{}, &model.AuditLog{}))
			var version string
			query := "SELECT version()"
			if dialect.kind == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("database: %s %s", dialect.kind, version)

			inviter := &model.User{Username: "inviter", AffCode: "invite-source", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default"}
			require.NoError(t, db.Create(inviter).Error)
			putOption := func(key string, value any) *httptest.ResponseRecorder {
				body, err := common.Marshal(OptionUpdateRequest{Key: key, Value: value})
				require.NoError(t, err)
				response := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(response)
				c.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(string(body)))
				c.Set("role", common.RoleRootUser)
				UpdateOption(c)
				return response
			}
			for _, enabled := range []bool{true, false, true} {
				response := putOption("RegisterAffCodeRequired", enabled)
				require.Contains(t, response.Body.String(), `"success":true`)
				assert.Equal(t, enabled, common.RegisterAffCodeRequired, "saving must change registration enforcement immediately")
				var saved model.Option
				require.NoError(t, db.Where(&model.Option{Key: "RegisterAffCodeRequired"}).First(&saved).Error)
				assert.Equal(t, fmt.Sprint(enabled), saved.Value)
			}
			for i, test := range []struct {
				code              string
				optional, success bool
			}{{code: ""}, {code: "invalid"}, {code: " invite-source ", success: true}, {code: "", optional: true, success: true}} {
				common.RegisterAffCodeRequired = !test.optional
				username := fmt.Sprintf("signup-%d", i)
				body, err := common.Marshal(map[string]string{"username": username, "password": "invitation-password", "aff_code": test.code})
				require.NoError(t, err)
				response := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(response)
				c.Request = httptest.NewRequest(http.MethodPost, "/api/user/register", strings.NewReader(string(body)))
				Register(c)
				var result struct{ Success bool }
				require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
				assert.Equal(t, test.success, result.Success, response.Body.String())
				var user model.User
				err = db.Where("username = ?", username).First(&user).Error
				if test.success {
					require.NoError(t, err)
					if !test.optional {
						assert.Equal(t, inviter.Id, user.InviterId)
					}
				} else {
					assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
				}
			}
			common.RegisterAffCodeRequired = true
			provider := &authFlowTestOAuthProvider{}
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodGet, "/api/oauth/test", nil)
			for _, code := range []string{"", "invalid"} {
				user, _, err := findOrCreateOAuthUser(c, provider, &oauth.OAuthUser{ProviderUserID: "external-user"}, &oauth.OAuthToken{}, code)
				assert.Nil(t, user)
				require.Error(t, err)
				assert.EqualError(t, err, "A valid invitation code is required to register")
				response := httptest.NewRecorder()
				errorContext, _ := gin.CreateTestContext(response)
				handleOAuthError(errorContext, err)
				assert.Contains(t, response.Body.String(), "A valid invitation code is required to register")
			}
			user, _, err := findOrCreateOAuthUser(c, provider, &oauth.OAuthUser{ProviderUserID: "external-user"}, &oauth.OAuthToken{}, "invite-source")
			require.NoError(t, err)
			assert.Equal(t, inviter.Id, user.InviterId)

			for _, invalid := range []string{"NaN", "+Inf", "-1", "100.1", "garbage"} {
				assert.Equal(t, http.StatusBadRequest, putOption("InviterRechargeRewardPercent", invalid).Code)
			}
			payment.ComplianceConfirmed = false
			assert.Contains(t, putOption("InviterRechargeRewardPercent", 10).Body.String(), `"success":false`)
			payment.ComplianceConfirmed = true
			require.Contains(t, putOption("InviterRechargeRewardPercent", 10).Body.String(), `"success":true`)
			assert.Equal(t, 10.0, common.InviterRechargeRewardPercent)

			for i, provider := range []string{model.PaymentProviderEpay, model.PaymentProviderStripe, model.PaymentProviderCreem, model.PaymentProviderWaffo, model.PaymentProviderWaffoPancake, "manual"} {
				t.Run(provider, func(t *testing.T) {
					require.NoError(t, db.Model(inviter).Updates(map[string]any{"aff_quota": 0, "aff_history": 0}).Error)
					invitee := &model.User{Username: "paid-" + provider, AffCode: "paid-" + provider, Status: common.UserStatusEnabled, InviterId: inviter.Id}
					require.NoError(t, db.Create(invitee).Error)
					orderProvider := provider
					if provider == "manual" {
						orderProvider = model.PaymentProviderEpay
					}
					order := &model.TopUp{UserId: invitee.Id, TradeNo: fmt.Sprintf("paid-order-%d", i), PaymentProvider: orderProvider, PaymentMethod: "alipay", Amount: 2, Money: 0.02, Status: common.TopUpStatusPending}
					creditedQuota := 1000000
					if provider == model.PaymentProviderStripe {
						order.Money = 2
					}
					if provider == model.PaymentProviderCreem {
						order.Amount = 1000000
					}
					require.NoError(t, db.Create(order).Error)
					complete := func() error {
						switch provider {
						case model.PaymentProviderEpay:
							_, err := model.RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
							return err
						case model.PaymentProviderStripe:
							return model.Recharge(order.TradeNo, "customer", "127.0.0.1")
						case model.PaymentProviderCreem:
							return model.RechargeCreem(order.TradeNo, "", "", "127.0.0.1")
						case model.PaymentProviderWaffo:
							return model.RechargeWaffo(order.TradeNo, "127.0.0.1")
						case model.PaymentProviderWaffoPancake:
							return model.RechargeWaffoPancake(order.TradeNo)
						default:
							return model.ManualCompleteTopUp(order.TradeNo, "127.0.0.1")
						}
					}
					require.NoError(t, complete())
					_ = complete() // Some providers reject replay instead of returning a no-op.
					var storedInviter, storedInvitee model.User
					require.NoError(t, db.First(&storedInviter, inviter.Id).Error)
					require.NoError(t, db.First(&storedInvitee, invitee.Id).Error)
					assert.Equal(t, creditedQuota, storedInvitee.Quota)
					assert.Equal(t, creditedQuota/10, storedInviter.AffQuota)
					assert.Equal(t, creditedQuota/10, storedInviter.AffHistoryQuota)
					var logs int64
					require.NoError(t, db.Model(&model.Log{}).Where("user_id = ? AND type = ?", inviter.Id, model.LogTypeSystem).Count(&logs).Error)
					assert.EqualValues(t, i+1, logs, "replay must not duplicate referral logs")
				})
			}
			invitee := &model.User{Username: "boundary", AffCode: "boundary", Status: common.UserStatusEnabled, InviterId: inviter.Id}
			require.NoError(t, db.Create(invitee).Error)
			require.NoError(t, db.Model(inviter).Updates(map[string]any{"aff_quota": common.MaxWalletQuota, "aff_history": common.MaxWalletQuota}).Error)
			order := &model.TopUp{UserId: invitee.Id, TradeNo: "overflow-order", PaymentProvider: model.PaymentProviderEpay, Amount: 2, Status: common.TopUpStatusPending}
			require.NoError(t, db.Create(order).Error)
			_, err = model.RechargeEpay(order.TradeNo, "", "")
			assert.ErrorIs(t, err, model.ErrWalletQuotaLimitExceeded)
			require.NoError(t, db.First(order, order.Id).Error)
			assert.Equal(t, common.TopUpStatusPending, order.Status)
			require.NoError(t, db.First(invitee, invitee.Id).Error)
			assert.Zero(t, invitee.Quota, "failed reward must roll back the top-up too")
			require.NoError(t, db.Model(inviter).Updates(map[string]any{"aff_quota": 0, "aff_history": 0}).Error)
			if dialect.kind != "sqlite" {
				var wg sync.WaitGroup
				errors := make(chan error, 2)
				for range 2 {
					wg.Go(func() { _, err := model.RechargeEpay(order.TradeNo, "", ""); errors <- err })
				}
				wg.Wait()
				close(errors)
				for err := range errors {
					require.NoError(t, err)
				}
			} else {
				_, err := model.RechargeEpay(order.TradeNo, "", "")
				require.NoError(t, err)
			}
			require.NoError(t, db.First(inviter, inviter.Id).Error)
			assert.Equal(t, 100000, inviter.AffQuota, "concurrent callbacks must reward exactly once")
			for i, test := range []struct {
				name      string
				percent   float64
				compliant bool
				inviterID int
				status    int
			}{
				{name: "zero disables", compliant: true, inviterID: inviter.Id, status: common.UserStatusEnabled},
				{name: "compliance disabled", percent: 10, inviterID: inviter.Id, status: common.UserStatusEnabled},
				{name: "no inviter", percent: 10, compliant: true, status: common.UserStatusEnabled},
				{name: "disabled inviter", percent: 10, compliant: true, inviterID: inviter.Id, status: common.UserStatusDisabled},
			} {
				common.InviterRechargeRewardPercent = test.percent
				payment.ComplianceConfirmed = test.compliant
				require.NoError(t, db.Model(inviter).Update("status", test.status).Error)
				noRewardUser := &model.User{Username: fmt.Sprintf("no-reward-%d", i), AffCode: fmt.Sprintf("no-reward-%d", i), InviterId: test.inviterID}
				require.NoError(t, db.Create(noRewardUser).Error)
				noRewardOrder := &model.TopUp{UserId: noRewardUser.Id, TradeNo: fmt.Sprintf("no-reward-order-%d", i), PaymentProvider: model.PaymentProviderEpay, Amount: 1, Status: common.TopUpStatusPending}
				require.NoError(t, db.Create(noRewardOrder).Error)
				_, err := model.RechargeEpay(noRewardOrder.TradeNo, "", "")
				require.NoError(t, err, test.name)
				require.NoError(t, db.First(inviter, inviter.Id).Error)
				assert.Equal(t, 100000, inviter.AffQuota, test.name)
			}
		})
	}
}
