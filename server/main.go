package main

import (
	"context"
	"embed"
	"errors"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/tt22yui/zfook/api"
	"github.com/tt22yui/zfook/store"
)

//go:embed all:web/dist
var distFS embed.FS

func main() {
	cfg := loadConfig()

	st, err := store.Open(cfg.Data)
	if err != nil {
		log.Fatalf("open data dir %s: %v", cfg.Data, err)
	}
	defer st.Close()

	dist, err := fs.Sub(distFS, "web/dist")
	if err != nil {
		log.Fatalf("embed web/dist: %v", err)
	}

	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           api.New(st, dist),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("zfook %s listening on %s (data: %s)", api.Version, cfg.Addr, cfg.Data)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("listen: %v", err)
		}
	}()

	// 优雅退出
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
	log.Print("zfook stopped")
}
