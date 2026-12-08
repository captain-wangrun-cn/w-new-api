package helper

import (
	"sync"

	"github.com/gin-gonic/gin"
)

const ginKeySSEGate = "relay_sse_gate"

// SSEGate buffers outbound SSE writes so a stream that fails before any
// meaningful output reached the client can be retried on a clean connection.
// While holding, every write captured through Pass is deferred; Release
// replays them in order. A gate must be created per relay attempt.
type SSEGate struct {
	mu       sync.Mutex
	holding  bool
	released bool
	writes   []func() error
}

// HoldSSEOutput installs a fresh holding gate on the context.
func HoldSSEOutput(c *gin.Context) *SSEGate {
	g := &SSEGate{holding: true}
	c.Set(ginKeySSEGate, g)
	return g
}

// GateFrom returns the gate installed on the context, or nil.
func GateFrom(c *gin.Context) *SSEGate {
	if c == nil {
		return nil
	}
	v, ok := c.Get(ginKeySSEGate)
	if !ok {
		return nil
	}
	g, _ := v.(*SSEGate)
	return g
}

// Pass runs write immediately, or buffers it while the gate is holding.
// A nil gate always runs the write.
func (g *SSEGate) Pass(write func() error) error {
	if g == nil {
		return write()
	}
	g.mu.Lock()
	if g.holding {
		g.writes = append(g.writes, write)
		g.mu.Unlock()
		return nil
	}
	g.mu.Unlock()
	return write()
}

// Release flushes buffered writes and lets subsequent writes through.
func (g *SSEGate) Release() {
	if g == nil {
		return
	}
	g.mu.Lock()
	if !g.holding {
		g.mu.Unlock()
		return
	}
	g.holding = false
	g.released = true
	pending := g.writes
	g.writes = nil
	g.mu.Unlock()
	for _, w := range pending {
		_ = w()
	}
}

// Holding reports whether writes are still being buffered.
func (g *SSEGate) Holding() bool {
	if g == nil {
		return false
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.holding
}

// Released reports whether any output reached the client.
func (g *SSEGate) Released() bool {
	if g == nil {
		return false
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.released
}
