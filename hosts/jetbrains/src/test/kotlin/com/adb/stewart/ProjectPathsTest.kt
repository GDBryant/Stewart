package com.adb.stewart

import com.adb.stewart.host.ProjectPaths
import org.junit.Assert.assertEquals
import org.junit.Test

class ProjectPathsTest {
    @Test
    fun `path inside base becomes relative`() {
        assertEquals("src/x.ts", ProjectPaths.relative("/p", "/p/src/x.ts"))
    }

    @Test
    fun `path equal to base is unchanged`() {
        assertEquals("/p", ProjectPaths.relative("/p", "/p"))
    }

    @Test
    fun `sibling prefix dir is unchanged`() {
        assertEquals("/p2/x", ProjectPaths.relative("/p", "/p2/x"))
    }

    @Test
    fun `null and empty base leave the path unchanged`() {
        assertEquals("/p/src/x.ts", ProjectPaths.relative(null, "/p/src/x.ts"))
        assertEquals("/p/src/x.ts", ProjectPaths.relative("", "/p/src/x.ts"))
    }

    @Test
    fun `nested path becomes relative`() {
        assertEquals("a/b/c.txt", ProjectPaths.relative("/root/proj", "/root/proj/a/b/c.txt"))
    }
}
