package com.enonic.app.xphoot;

import com.enonic.xp.testing.ScriptRunnerSupport;

public class MainScriptTest
    extends ScriptRunnerSupport
{
    public MainScriptTest()
    {
        setAppKey( "com.enonic.app.xphoot" );
    }

    @Override
    public String getScriptTestFile()
    {
        return "/test/main-test.js";
    }
}
