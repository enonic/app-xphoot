package com.enonic.app.xphoot;

import com.enonic.xp.testing.ScriptRunnerSupport;

public class ApisScriptTest
    extends ScriptRunnerSupport
{
    public ApisScriptTest()
    {
        setAppKey( "com.enonic.app.xphoot" );
    }

    @Override
    public String getScriptTestFile()
    {
        return "/test/apis-test.js";
    }
}
