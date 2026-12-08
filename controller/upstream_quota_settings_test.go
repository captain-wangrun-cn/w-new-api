package controller

import (
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// An isolated database supplied by the verification harness; never production.
func TestUpstreamQuotaConsoleSecretPersistsAndNeverReturns(t *testing.T) {
	var dialect gorm.Dialector = sqlite.Open(":memory:")
	switch os.Getenv("QUOTA_TEST_DB") {
	case "mysql":
		dialect = mysql.Open(os.Getenv("QUOTA_TEST_DSN"))
	case "postgres":
		dialect = postgres.Open(os.Getenv("QUOTA_TEST_DSN"))
	}
	db, err := gorm.Open(dialect, &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	defer sqlDB.Close()
	require.NoError(t, db.AutoMigrate(&model.Option{}))
	previousDB := model.DB
	model.DB = db
	cs := console_setting.GetConsoleSetting()
	previousCS := *cs
	common.OptionMapRWMutex.Lock()
	previousMap := common.OptionMap
	common.OptionMap = map[string]string{}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		model.DB = previousDB
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previousMap
		*cs = previousCS
		common.OptionMapRWMutex.Unlock()
	})
	t.Setenv("SESSION_SECRET", "persistent-test-secret")
	key := "console_setting.upstream_quota_api_key"
	encrypted, err := console_setting.NormalizeUpstreamQuotaConnection(key, "test-cpa-key")
	require.NoError(t, err)
	require.NoError(t, model.UpdateOptionsBulk(map[string]string{key: encrypted}))
	var stored model.Option
	require.NoError(t, db.Where(&model.Option{Key: key}).First(&stored).Error)
	assert.NotContains(t, stored.Value, "test-cpa-key")
	decoded, err := console_setting.DecryptUpstreamQuotaKey(stored.Value)
	require.NoError(t, err)
	assert.Equal(t, "test-cpa-key", decoded)
	response := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(response)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/option/", nil)
	GetOptions(ctx)
	assert.Equal(t, http.StatusOK, response.Code)
	assert.NotContains(t, response.Body.String(), encrypted)
	assert.NotContains(t, response.Body.String(), "test-cpa-key")
	assert.NotContains(t, response.Body.String(), `"key":"`+key+`"`)
	assert.Contains(t, response.Body.String(), `"key":"console_setting.upstream_quota_key_configured","value":"true"`)
}
