// Websocket messages across a cluster. XP sends a websocket message only to the sockets connected to the
// node that sends it, and keeps the groups of sockets on each node apart: a player may be connected to
// one node and the host to another. So a message for other sessions, and taking another session out of
// a group, is done here on this node at once and passed to the other nodes in a distributed event, where
// the listener (see listen) does the same for the sockets connected there. Events from one node arrive in
// the order they were sent. Answers to the session whose message is handled, and putting it in a group,
// need none of this: that session is connected to this node.

import {removeFromGroup, send, sendToGroup} from '/lib/xp/websocket';
import {listener, send as sendEvent} from '/lib/xp/event';

/** One websocket action, as it goes to the other nodes: only strings, so it travels as it is. */
interface Relayed {
    // send: value to the session target; group: value to the group target;
    // remove: the session value from the group target
    op: string;
    target: string;
    value: string;
}

// sent as custom.<type>
const EVENT_TYPE = `${app.name}.websocket`;

const apply = ({op, target, value}: Relayed) => {
    if (op === 'send') {
        send(target, value);
    } else if (op === 'group') {
        sendToGroup(target, value);
    } else if (op === 'remove') {
        removeFromGroup(target, value);
    }
};

const relay = (action: Relayed) => {
    apply(action);
    sendEvent({type: EVENT_TYPE, distributed: true, data: action});
};

/** Sends a message to a websocket session, on whichever node it is connected to. */
export const toSession = (id: string, message: string) => relay({op: 'send', target: id, value: message});

/** Sends a message to every websocket session in a group, on every node. */
export const toGroup = (group: string, message: string) => relay({op: 'group', target: group, value: message});

/** Takes a websocket session out of a group, on whichever node it is connected to. */
export const leaveGroup = (group: string, id: string) => relay({op: 'remove', target: group, value: id});

/**
 * Does on this node what other nodes relay: call once on every node, when the app starts. Actions from
 * this node were done when they were relayed.
 */
export const listen = () => listener<Relayed>({
    type: `custom.${EVENT_TYPE}`,
    localOnly: false,
    callback: (event) => {
        if (!event.localOrigin) {
            apply(event.data);
        }
    }
});
