package helper

import (
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func TestSSEGateHoldsAndReplays(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(nil)

	g := HoldSSEOutput(c)
	assert.True(t, g.Holding())
	assert.Same(t, g, GateFrom(c))

	ran := 0
	err := g.Pass(func() error { ran++; return nil })
	assert.NoError(t, err)
	assert.Equal(t, 0, ran, "write buffered while holding")

	g.Release()
	assert.Equal(t, 1, ran, "buffered write replayed on release")
	assert.False(t, g.Holding())
	assert.True(t, g.Released())

	err = g.Pass(func() error { ran++; return nil })
	assert.NoError(t, err)
	assert.Equal(t, 2, ran, "writes pass through after release")

	g.Release()
	assert.Equal(t, 2, ran, "release is idempotent")
}

func TestSSEGateNilSafe(t *testing.T) {
	var g *SSEGate
	ran := 0
	assert.NoError(t, g.Pass(func() error { ran++; return nil }))
	assert.Equal(t, 1, ran)
	assert.False(t, g.Holding())
	assert.False(t, g.Released())
	g.Release()
	assert.Equal(t, 1, ran)
	assert.Nil(t, GateFrom(nil))
}
