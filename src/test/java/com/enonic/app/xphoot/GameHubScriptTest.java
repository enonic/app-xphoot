package com.enonic.app.xphoot;

import com.enonic.xp.testing.ScriptRunnerSupport;

public class GameHubScriptTest
    extends ScriptRunnerSupport
{
    public GameHubScriptTest()
    {
        setAppKey( "com.enonic.app.xphoot" );
    }

    @Override
    public String getScriptTestFile()
    {
        return "/test/game-hub-test.js";
    }
}
