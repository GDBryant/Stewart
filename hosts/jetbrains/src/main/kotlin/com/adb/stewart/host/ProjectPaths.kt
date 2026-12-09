package com.adb.stewart.host

internal object ProjectPaths {
    fun relative(base: String?, abs: String): String =
        if (!base.isNullOrEmpty() && abs.startsWith("$base/")) abs.removePrefix("$base/") else abs
}
