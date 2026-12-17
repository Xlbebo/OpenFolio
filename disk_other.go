//go:build !darwin && !linux

package main

func freeSpace(string) int64 { return -1 }
