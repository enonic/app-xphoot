package com.enonic.app.xphoot;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Live games, shared by all script contexts of the app.
 * <p>
 * Script engines such as GraalJS keep module state per script context, so the game hub
 * keeps its state here instead of in module variables. Used from scripts with
 * {@code __.newBean('com.enonic.app.xphoot.GameRegistry')}; all instances share the same state.
 * All keys and values are strings.
 */
public final class GameRegistry
{
    /** How long a game is kept after its master disconnected, so the master can reconnect. */
    private static final Duration ABANDONED_AFTER = Duration.ofHours( 1 );

    private static final Map<String, Game> GAMES = new ConcurrentHashMap<>();

    private static final Map<String, Player> PLAYERS = new ConcurrentHashMap<>();

    private static final class Game
    {
        final String gameId;

        volatile String masterSessionId;

        volatile Instant masterLeftAt;

        Game( final String gameId, final String masterSessionId )
        {
            this.gameId = gameId;
            this.masterSessionId = masterSessionId;
        }
    }

    private record Player(String pin, String nick)
    {
    }

    /**
     * Registers a new game, or the reconnected master of an existing one.
     *
     * @return false if the pin is taken by another game (different game content)
     */
    public boolean startGame( final String pin, final String masterSessionId, final String gameId )
    {
        purgeAbandoned();
        final Game game = GAMES.computeIfAbsent( pin, key -> new Game( gameId, masterSessionId ) );
        if ( !game.gameId.equals( gameId ) )
        {
            return false;
        }
        game.masterSessionId = masterSessionId;
        game.masterLeftAt = null;
        return true;
    }

    public boolean hasGame( final String pin )
    {
        return GAMES.containsKey( pin );
    }

    /** The connected master session of a game, or null. */
    public String getMaster( final String pin )
    {
        final Game game = GAMES.get( pin );
        return game == null || game.masterLeftAt != null ? null : game.masterSessionId;
    }

    /**
     * Marks the given master session as disconnected. The game and its players are kept for a while,
     * so they can carry on when the master reconnects with the same pin.
     *
     * @return the pin of the game, or null if the session was not a master
     */
    public String masterLeft( final String sessionId )
    {
        for ( Map.Entry<String, Game> entry : GAMES.entrySet() )
        {
            final Game game = entry.getValue();
            if ( sessionId.equals( game.masterSessionId ) && game.masterLeftAt == null )
            {
                game.masterLeftAt = Instant.now();
                return entry.getKey();
            }
        }
        return null;
    }

    /**
     * Removes a game and its players.
     *
     * @return the id of the game content, or null if the game had already ended
     */
    public String endGame( final String pin )
    {
        final Game game = GAMES.remove( pin );
        if ( game == null )
        {
            return null;
        }
        PLAYERS.values().removeIf( player -> player.pin().equals( pin ) );
        return game.gameId;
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

    private static void purgeAbandoned()
    {
        final Instant limit = Instant.now().minus( ABANDONED_AFTER );
        GAMES.forEach( ( pin, game ) -> {
            final Instant leftAt = game.masterLeftAt;
            if ( leftAt != null && leftAt.isBefore( limit ) && GAMES.remove( pin, game ) )
            {
                PLAYERS.values().removeIf( player -> player.pin().equals( pin ) );
            }
        } );
    }
}
