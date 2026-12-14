package main

import (
	"os"
	"path/filepath"
)

// Config 是启动配置，全部来自环境变量。
type Config struct {
	Addr string // ZFOOK_ADDR，默认 :8080
	Data string // ZFOOK_DATA，默认 ./data
}

func loadConfig() Config {
	addr := os.Getenv("ZFOOK_ADDR")
	if addr == "" {
		addr = ":8080"
	}
	data := os.Getenv("ZFOOK_DATA")
	if data == "" {
		data = "./data"
	}
	if abs, err := filepath.Abs(data); err == nil {
		data = abs
	}
	return Config{Addr: addr, Data: data}
}
