package com.enonic.app.xphoot;

import org.osgi.service.component.annotations.Component;

import com.enonic.xp.admin.extension.AdminExtensionResponseProcessor;
import com.enonic.xp.portal.PortalRequest;
import com.enonic.xp.portal.PortalResponse;

/**
 * The song selectors in Content Studio show each song with its cover, which comes from the music service's
 * image servers: Content Studio's Content Security Policy lets its pages load images from them.
 * <p>
 * Keyed to the Apple Music selector; the Deezer one is mounted in the same places (the custom selector
 * interface), so it gets the covers of both.
 */
@Component(immediate = true, property = "key=com.enonic.app.xphoot:music")
public final class SongArtworkPolicy
    implements AdminExtensionResponseProcessor
{
    /** Apple Music covers (is1-ssl.mzstatic.com to is5-ssl…) and Deezer's (cdn-images.dzcdn.net, e-cdns-images…) */
    static final String[] ARTWORK_HOSTS = {"https://*.mzstatic.com", "https://*.dzcdn.net"};

    @Override
    public PortalResponse process( final PortalRequest request, final PortalResponse response )
    {
        request.getContentSecurityPolicy().imgSrc( ARTWORK_HOSTS );
        return response;
    }
}
