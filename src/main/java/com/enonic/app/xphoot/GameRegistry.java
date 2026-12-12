package com.enonic.app.xphoot;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Live games, shared by all script contexts of the app.
 * <p>
 * Script engines such as GraalJS keep module state per script context, so the game hub
 * keeps its state here instead of in module variables. Used from scripts with
 * {@code __.newBean('com.enonic.app.xphoot.GameRegistry')}; all instances share the same maps.
 */
public final class GameRegistry
{
    private static final Map<String, String> MASTERS = new ConcurrentHashMap<>();

    private static final Map<String, Player> PLAYERS = new ConcurrentHashMap<>();

    private record Player(String pin, String nick)
    {
    }

    /** Registers the master session of the game with the given pin. */
    public void setMaster( final String pin, final String sessionId )
    {
        MASTERS.put( pin, sessionId );
    }

    /** The master session of a game, or null if there is no such game. */
    public String getMaster( final String pin )
    {
        return MASTERS.get( pin );
    }

    public boolean hasGame( final String pin )
    {
        return MASTERS.containsKey( pin );
    }

    /**
     * Unregisters the given master session, if it hosts a game. Players are kept, so they
     * can carry on when the master reconnects with the same pin.
     *
     * @return the pin of the game, or null if the session was not a master
     */
    public String removeMasterSession( final String sessionId )
    {
        for ( Map.Entry<String, String> entry : MASTERS.entrySet() )
        {
            if ( entry.getValue().equals( sessionId ) && MASTERS.remove( entry.getKey(), sessionId ) )
            {
                return entry.getKey();
            }
        }
        return null;
    }

    public void addPlayer( final String sessionId, final String pin, final String nick )
    {
        PLAYERS.put( sessionId, new Player( pin, nick ) );
    }

    public void removePlayer( final String sessionId )
    {
        PLAYERS.remove( sessionId );
    }

    /** The pin of the game a player session belongs to, or null if unknown. */
    public String getPlayerPin( final String sessionId )
    {
        final Player player = PLAYERS.get( sessionId );
        return player == null ? null : player.pin();
    }

    public boolean isNickInUse( final String pin, final String nick )
    {
        return PLAYERS.values().stream().anyMatch( player -> player.pin().equals( pin ) && player.nick().equals( nick ) );
    }
}
