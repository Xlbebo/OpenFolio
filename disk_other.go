//go:build !darwin && !linux

package main

func diskSpace(string) (int64, int64) { return -1, -1 }
func hostMemory() int64               { return -1 }
