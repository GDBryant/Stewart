package com.adb.stewart.sidecar

import java.io.File

internal class SidecarStartupSink(
    val onCancelled: () -> Unit,
    val onResolveFailed: (Exception) -> Unit,
    val onReady: (File, Boolean) -> Unit,
    val onInstallFailed: (Exception) -> Unit,
)

internal fun runSidecarStartup(resolve: () -> Pair<File, Boolean>, canceled: () -> Boolean, sink: SidecarStartupSink) {
    val (node, downloaded) = try {
        resolve()
    } catch (e: Exception) {
        if (canceled()) sink.onCancelled() else sink.onResolveFailed(e)
        return
    }
    try {
        if (canceled()) {
            sink.onCancelled()
            return
        }
        sink.onReady(node, downloaded)
    } catch (e: Exception) {
        sink.onInstallFailed(e)
    }
}
