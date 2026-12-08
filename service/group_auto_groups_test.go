package service

import (
	"fmt"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func configureRequestAutoGroupsTest(t *testing.T) {
	t.Helper()
	originalMax := setting.GetMaxTokenAutoGroups()
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalRatios := ratio_setting.GroupRatio2JSONString()
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("2"))
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`["vip","default","svip"]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP","svip":"SVIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1,"svip":1}`))
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprintf("%d", originalMax)))
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalRatios))
	})
}

func newRequestAutoGroupsContext() *gin.Context {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	return ctx
}

func TestGetRequestAutoGroupsInheritedListIsNotLimited(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Equal(t, []string{"vip", "default", "svip"}, groups)
}

func TestGetRequestAutoGroupsFiltersBeforeApplyingCurrentLimit(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"revoked", "vip", "default", "svip"})
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`[]`))

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Equal(t, []string{"vip", "default"}, groups)
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("1"))
	assert.Equal(t, []string{"vip"}, GetRequestAutoGroups(ctx, "default"))
}

func TestGetRequestAutoGroupsDoesNotFallBackAfterPermissionChange(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip"})
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Empty(t, groups)
}

func TestRootRoleIgnoresUserSelectableGroups(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))

	rootUsable := GetUserUsableGroups("default", common.RoleRootUser)
	assert.Contains(t, rootUsable, "vip")
	assert.Contains(t, rootUsable, "svip")
	assert.Contains(t, rootUsable, "default")
	assert.Contains(t, rootUsable, "auto")
	// Unconfigured groups stay invisible even for root.
	assert.NotContains(t, rootUsable, "nonexistent")
	// A root user's own group remains usable even without a configured ratio.
	assert.Contains(t, GetUserUsableGroups("custom", common.RoleRootUser), "custom")

	// Admin and common users keep the configured restriction.
	for _, role := range []int{common.RoleAdminUser, common.RoleCommonUser} {
		usable := GetUserUsableGroups("default", role)
		assert.Contains(t, usable, "default")
		assert.NotContains(t, usable, "vip", "role %d must keep the restriction", role)
		assert.NotContains(t, usable, "svip", "role %d must keep the restriction", role)
		assert.False(t, IsUserSelectableGroup("default", "vip", role))
		assert.Equal(t, []string{"default"}, GetUserAutoGroup("default", role))
	}

	// Omitting the role keeps the non-root behavior for existing callers.
	assert.NotContains(t, GetUserUsableGroups("default"), "vip")

	assert.True(t, IsUserSelectableGroup("default", "vip", common.RoleRootUser))
	assert.Equal(t, []string{"vip", "default", "svip"}, GetUserAutoGroup("default", common.RoleRootUser))
}

func TestContextRoleDefaultsToCommonWithoutAuth(t *testing.T) {
	ctx := newRequestAutoGroupsContext()

	assert.Equal(t, common.RoleCommonUser, ContextRole(ctx))

	common.SetContextKey(ctx, constant.ContextKeyUserRole, common.RoleRootUser)
	assert.Equal(t, common.RoleRootUser, ContextRole(ctx))
}

func TestRequestChainUsesRoleFromContext(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))

	// Browser-session style context: the auth middleware stores the role under
	// ContextKeyUserRole; the relay chain must pick it up from there.
	sessionCtx := newRequestAutoGroupsContext()
	common.SetContextKey(sessionCtx, constant.ContextKeyUserRole, common.RoleRootUser)
	assert.Equal(t, []string{"vip", "default", "svip"}, GetRequestAutoGroups(sessionCtx, "default"))

	// API-token style context: the role comes from the token owner, and the
	// root owner still cannot escape an explicit per-token auto-group snapshot.
	tokenCtx := newRequestAutoGroupsContext()
	common.SetContextKey(tokenCtx, constant.ContextKeyUserRole, common.RoleRootUser)
	common.SetContextKey(tokenCtx, constant.ContextKeyTokenAutoGroups, []string{"vip"})
	assert.Equal(t, []string{"vip"}, GetRequestAutoGroups(tokenCtx, "default"))

	// The token snapshot cannot smuggle in a group without a configured ratio,
	// even for the root owner.
	common.SetContextKey(tokenCtx, constant.ContextKeyTokenAutoGroups, []string{"vip", "unconfigured"})
	assert.Equal(t, []string{"vip"}, GetRequestAutoGroups(tokenCtx, "default"))

	// Non-root owners keep the configured restriction in the same chain.
	commonCtx := newRequestAutoGroupsContext()
	common.SetContextKey(commonCtx, constant.ContextKeyUserRole, common.RoleCommonUser)
	assert.Equal(t, []string{"default"}, GetRequestAutoGroups(commonCtx, "default"))
}
