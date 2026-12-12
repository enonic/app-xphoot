package com.enonic.app.xphoot;

import com.enonic.lib.thymeleaf.view.ViewFunctionService;
import com.enonic.xp.testing.ScriptRunnerSupport;

/**
 * Renders the results page with the real Thymeleaf library. The page uses no view functions
 * (pageUrl and the like), so the service behind them only has to be there.
 */
public class ResultScriptTest
    extends ScriptRunnerSupport
{
    public ResultScriptTest()
    {
        setAppKey( "com.enonic.app.xphoot" );
    }

    @Override
    protected void initialize()
        throws Exception
    {
        super.initialize();
        addService( ViewFunctionService.class, params -> null );
    }

    @Override
    public String getScriptTestFile()
    {
        return "/test/result-test.js";
    }
}
