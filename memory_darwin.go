package main

import "golang.org/x/sys/unix"

func hostMemory() int64 {
	n, err := unix.SysctlUint64("hw.memsize")
	if err != nil {
		return -1
	}
	return int64(n)
}
