package com.enonic.app.xphoot;

import java.util.List;

import org.junit.jupiter.api.Test;

import com.enonic.xp.portal.PortalRequest;
import com.enonic.xp.portal.PortalResponse;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;

class SongArtworkPolicyTest
{
    @Test
    void contentStudioMayShowTheSongCovers()
    {
        final PortalRequest request = new PortalRequest();
        final PortalResponse response = PortalResponse.create().build();

        assertSame( response, new SongArtworkPolicy().process( request, response ), "the page itself is left as it is" );
        assertEquals( List.of( "https://*.mzstatic.com", "https://*.dzcdn.net" ),
                      request.getContentSecurityPolicy().directive( "img-src" ).orElseThrow(),
                      "images from the Apple Music and Deezer image servers" );
    }
}
