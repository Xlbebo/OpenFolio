package main

import (
	"golang.org/x/sys/unix"
	"os"
	"strconv"
	"strings"
)

func hostMemory() int64 {
	var s unix.Sysinfo_t
	if unix.Sysinfo(&s) != nil {
		return -1
	}
	total := int64(s.Totalram) * int64(s.Unit)
	// A self-hosted container can have much less memory than its host.
	for _, name := range []string{"/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"} {
		b, err := os.ReadFile(name)
		if err != nil {
			continue
		}
		if n, err := strconv.ParseInt(strings.TrimSpace(string(b)), 10, 64); err == nil && n > 0 {
			total = min(total, n)
		}
	}
	return total
}
