//go:build darwin || linux

package main

import "golang.org/x/sys/unix"

func diskSpace(dir string) (int64, int64) {
	var s unix.Statfs_t
	if unix.Statfs(dir, &s) != nil || s.Bsize <= 0 || s.Blocks == 0 {
		return -1, -1
	}
	// Bavail excludes blocks reserved for the system. OpenFolio cannot offer them.
	total := int64(s.Blocks) * int64(s.Bsize)
	return total, min(total, max(0, int64(s.Bavail)*int64(s.Bsize)))
}
