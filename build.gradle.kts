plugins {
    `maven-publish`
    id("com.enonic.defaults") version "2.1.7"
    id("com.enonic.xp.app")
    id("com.github.node-gradle.node") version "7.1.0"
}

val xpVersion = providers.gradleProperty("xpVersion").get()

dependencies {
    include(xplibs.content)
    include(xplibs.context)
    include(xplibs.cluster)
    include(xplibs.project)
    include(xplibs.export)
    include(xplibs.grid)
    include(xplibs.i18n)
    include(xplibs.io)
    include(xplibs.portal)
    include(xplibs.websocket)
    include(xplibs.event)
    include(libs.lib.thymeleaf)
    include(libs.lib.cache)
    include(libs.lib.httpClient)
    include(libs.lib.asset)
    include(libs.lib.qrcode)

    // Java: SongArtworkPolicy lets Content Studio show the song covers (XP provides these at run time)
    compileOnly(xplibs.api.admin)
    compileOnly(xplibs.api.portal)
    compileOnly(xplibs.api.web)
    compileOnly("org.osgi:org.osgi.service.component.annotations:1.5.1")

    testImplementation("com.enonic.xp:testing:$xpVersion")
    testImplementation(xplibs.api.admin)
    testImplementation(xplibs.api.portal)
    testImplementation(xplibs.api.web)
    testImplementation("org.junit.jupiter:junit-jupiter-api:6.1.3")
    testRuntimeOnly("org.junit.jupiter:junit-jupiter-engine:6.1.3")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher:6.1.3")
}

repositories {
    mavenCentral()
    xp.enonicRepo("dev")
}

// TypeScript and Less are compiled by pnpm (package.json) to build/compiled, which goes into the app as
// resources. Gradle downloads Node and pnpm itself; -PnodeDownload=false uses the ones on the PATH.
node {
    download = providers.gradleProperty("nodeDownload").map { it.toBoolean() }.orElse(true)
    version = "26.15.0"
    pnpmVersion = "10.28.0"
}

val compileFrontend = tasks.register<com.github.gradle.node.pnpm.task.PnpmTask>("compileFrontend") {
    description = "Compiles the TypeScript and Less sources."
    dependsOn(tasks.pnpmInstall)
    args = listOf("run", "build")
    inputs.files(fileTree("src/main/resources") { include("**/*.ts", "**/*.less", "**/*.svg", "**/tsconfig*.json") })
    inputs.files("package.json", "pnpm-lock.yaml", "tsconfig.json", "build-css.mjs", "build-assets.mjs", "pnpm-workspace.yaml")
    outputs.dir(layout.buildDirectory.dir("compiled"))
}

tasks.processResources {
    exclude("**/*.ts", "**/*.less", "**/tsconfig*.json")
    from(compileFrontend)
}

tasks.test {
    useJUnitPlatform()
}

app {
    // Becomes X-System-Version [8.1,9): GraalJS is available from XP 8.1. The XP libraries follow this version.
    systemVersion = xpVersion
    scriptEngine = "GraalJS"
}

xp {
    scriptEngines = listOf("GraalJS")
}
