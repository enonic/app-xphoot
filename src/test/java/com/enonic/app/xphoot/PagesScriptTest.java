package com.enonic.app.xphoot;

import com.enonic.xp.testing.ScriptRunnerSupport;

public class PagesScriptTest
    extends ScriptRunnerSupport
{
    public PagesScriptTest()
    {
        setAppKey( "com.enonic.app.xphoot" );
    }

    @Override
    public String getScriptTestFile()
    {
        return "/test/pages-test.js";
    }
}
