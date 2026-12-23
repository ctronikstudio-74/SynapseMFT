import React, { useState } from 'react';
import './LDPDesktop.css';

interface LDPNode {
  id: string;
  name: string;
  x: number;
  y: number;
  status: 'ONLINE' | 'OFFLINE' | 'TRANSFERRING' | 'COMPROMISED';
  ip?: string;
  description?: string;
}
interface LDPConnection {
  from: string;
  to: string;
}

const initialNodes: LDPNode[] = [
  { id: '1', name: 'Node 1', x: 100, y: 100, status: 'ONLINE', ip: '10.0.0.1', description: 'Primary node' },
  { id: '2', name: 'Node 2', x: 400, y: 200, status: 'OFFLINE', ip: '10.0.0.2', description: 'Backup node' },
];
const initialConnections: LDPConnection[] = [
  { from: '1', to: '2' },
];

const LDPDesktop: React.FC = () => {
  const [nodes, setNodes] = useState<LDPNode[]>(initialNodes);
  const [connections, setConnections] = useState<LDPConnection[]>(initialConnections);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState<{x: number, y: number} | null>(null);
  const [editingNode, setEditingNode] = useState<LDPNode | null>(null);
  const [connectMode, setConnectMode] = useState<string | null>(null);
  const [windows, setWindows] = useState<string[]>([]);
  const [logWindows, setLogWindows] = useState<string[]>([]);
  const [fileWindows, setFileWindows] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<{msg: string, onYes: () => void} | null>(null);
  const [alertMsg, setAlertMsg] = useState<string | null>(null);
  const [fileList, setFileList] = useState<{[id: string]: string[]}>({});
  const [permMap, setPermMap] = useState<{[id: string]: {[fname: string]: string}}({});
  const [userMap, setUserMap] = useState<{[id: string]: string[]}>({});
  const [scheduler, setScheduler] = useState<{[id: string]: string}>({});
  const [bandwidth, setBandwidth] = useState<{[id: string]: number}>({});
  const [userWin, setUserWin] = useState<string[]>([]);
  const [schedWin, setSchedWin] = useState<string[]>([]);
  const [bandWin, setBandWin] = useState<string[]>([]);

  const onNodeMouseDown = (e: React.MouseEvent, id: string) => {
    setSelectedNode(id);
    const node = nodes.find(n => n.id === id);
    if (node) {
      setDragOffset({ x: e.clientX - node.x, y: e.clientY - node.y });
    }
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (selectedNode && dragOffset) {
      setNodes(nodes => nodes.map(n => n.id === selectedNode ? { ...n, x: e.clientX - dragOffset.x, y: e.clientY - dragOffset.y } : n));
    }
  };

  const onMouseUp = () => {
    setSelectedNode(null);
    setDragOffset(null);
  };

  const addNode = () => {
    const id = (nodes.length + 1).toString();
    setNodes([...nodes, { id, name: `Node ${id}`, x: 200, y: 200, status: 'ONLINE', ip: '', description: '' }]);
  };

  const openEditNode = (node: LDPNode) => {
    setEditingNode({ ...node });
    if (!windows.includes(node.id)) setWindows([...windows, node.id]);
  };

  const saveNode = () => {
    if (editingNode) {
      setNodes(nodes => nodes.map(n => n.id === editingNode.id ? editingNode : n));
      setEditingNode(null);
    }
  };

  const closeWindow = (id: string) => {
    setWindows(windows => windows.filter(w => w !== id));
    if (editingNode && editingNode.id === id) setEditingNode(null);
  };

  const startConnect = (id: string) => {
    setConnectMode(id);
  };

  const finishConnect = (id: string) => {
    if (connectMode && connectMode !== id) {
      setConnections([...connections, { from: connectMode, to: id }]);
    }
    setConnectMode(null);
  };

  const removeNode = (id: string) => {
    setConfirm({
      msg: `Remove node ${nodes.find(n => n.id === id)?.name}?`,
      onYes: () => {
        setNodes(nodes => nodes.filter(n => n.id !== id));
        setConnections(conns => conns.filter(c => c.from !== id && c.to !== id));
        setWindows(windows => windows.filter(w => w !== id));
        setLogWindows(lws => lws.filter(w => w !== id));
        setFileWindows(fws => fws.filter(w => w !== id));
        setConfirm(null);
      }
    });
  };

  const openLogWindow = (id: string) => {
    if (!logWindows.includes(id)) setLogWindows([...logWindows, id]);
  };
  const closeLogWindow = (id: string) => setLogWindows(lws => lws.filter(w => w !== id));

  const openFileWindow = (id: string) => {
    if (!fileWindows.includes(id)) setFileWindows([...fileWindows, id]);
  };
  const closeFileWindow = (id: string) => setFileWindows(fws => fws.filter(w => w !== id));

  const handleFileUpload = (id: string, files: FileList | null) => {
    if (!files) return;
    const names = Array.from(files).map(f => f.name);
    setFileList(flist => ({ ...flist, [id]: [...(flist[id]||[]), ...names] }));
    setAlertMsg(`Files uploaded to ${nodes.find(n => n.id === id)?.name}: ${names.join(', ')}`);
  };
  const handleFileDownload = (id: string, fname: string) => {
    setAlertMsg(`Simulated download of ${fname} from ${nodes.find(n => n.id === id)?.name}`);
  };
  const handlePermChange = (id: string, fname: string, perm: string) => {
    setPermMap(pmap => ({ ...pmap, [id]: { ...(pmap[id]||{}), [fname]: perm } }));
    setAlertMsg(`Permissions of ${fname} on ${nodes.find(n => n.id === id)?.name} changed to ${perm}`);
  };
  const handleFileDrop = (id: string, e: React.DragEvent) => {
    e.preventDefault();
    const files = e.dataTransfer.files;
    handleFileUpload(id, files);
  };

  const openUserWin = (id: string) => { if (!userWin.includes(id)) setUserWin([...userWin, id]); };
  const closeUserWin = (id: string) => setUserWin(w => w.filter(x => x !== id));
  const addUser = (id: string, uname: string) => {
    setUserMap(umap => ({ ...umap, [id]: [...(umap[id]||[]), uname] }));
    setAlertMsg(`User ${uname} added to ${nodes.find(n => n.id === id)?.name}`);
  };
  const openSchedWin = (id: string) => { if (!schedWin.includes(id)) setSchedWin([...schedWin, id]); };
  const closeSchedWin = (id: string) => setSchedWin(w => w.filter(x => x !== id));
  const setNodeSchedule = (id: string, cron: string) => {
    setScheduler(sch => ({ ...sch, [id]: cron }));
    setAlertMsg(`Schedule updated on ${nodes.find(n => n.id === id)?.name}`);
  };
  const openBandWin = (id: string) => { if (!bandWin.includes(id)) setBandWin([...bandWin, id]); };
  const closeBandWin = (id: string) => setBandWin(w => w.filter(x => x !== id));

  return (
    <div className="ldp-desktop" onMouseMove={onMouseMove} onMouseUp={onMouseUp}>
      <div className="desktop-toolbar">
        <button onClick={addNode}>Add node</button>
      </div>
      {nodes.map(node => (
        <div
          key={node.id}
          className={`ldp-node ${node.status.toLowerCase()}`}
          style={{ left: node.x, top: node.y }}
          onMouseDown={e => onNodeMouseDown(e, node.id)}
          onDoubleClick={() => openEditNode(node)}
        >
          <div className="node-title">{node.name}</div>
          <div className="node-status">{node.status}</div>
          <button className="node-btn" onClick={e => { e.stopPropagation(); startConnect(node.id); }}>Connect</button>
          <button className="node-btn" onClick={e => { e.stopPropagation(); openFileWindow(node.id); }}>File</button>
          <button className="node-btn" onClick={e => { e.stopPropagation(); openLogWindow(node.id); }}>Log</button>
          <button className="node-btn" onClick={e => { e.stopPropagation(); removeNode(node.id); }}>Remove</button>
          <button className="node-btn" onClick={e => { e.stopPropagation(); openUserWin(node.id); }}>Users</button>
          <button className="node-btn" onClick={e => { e.stopPropagation(); openSchedWin(node.id); }}>Scheduler</button>
          <button className="node-btn" onClick={e => { e.stopPropagation(); openBandWin(node.id); }}>Bandwidth</button>
        </div>
      ))}
      {/* Dynamic connections between nodes */}
      <svg className="ldp-network-svg">
        {connections.map((conn, i) => {
          const from = nodes.find(n => n.id === conn.from);
          const to = nodes.find(n => n.id === conn.to);
          if (!from || !to) return null;
          return (
            <line key={i} x1={from.x+60} y1={from.y+30} x2={to.x+60} y2={to.y+30} stroke="#0078d4" strokeWidth={3} />
          );
        })}
      </svg>
      {/* Desktop-style windows for node editing */}
      {windows.map(winId => {
        const node = nodes.find(n => n.id === winId);
        if (!node) return null;
        return (
          <div className="ldp-window" key={winId} style={{ left: node.x+140, top: node.y }}>
            <div className="window-header">
              <span>Configure {node.name}</span>
              <button className="close-btn" onClick={() => closeWindow(winId)}>×</button>
            </div>
            <div className="window-body">
              <label>Name:<input value={editingNode?.id === node.id ? editingNode.name : node.name} onChange={e => setEditingNode(editingNode && editingNode.id === node.id ? { ...editingNode, name: e.target.value } : node)} /></label>
              <label>IP:<input value={editingNode?.id === node.id ? editingNode.ip : node.ip} onChange={e => setEditingNode(editingNode && editingNode.id === node.id ? { ...editingNode, ip: e.target.value } : node)} /></label>
              <label>Description:<input value={editingNode?.id === node.id ? editingNode.description : node.description} onChange={e => setEditingNode(editingNode && editingNode.id === node.id ? { ...editingNode, description: e.target.value } : node)} /></label>
              <label>Status:
                <select value={editingNode?.id === node.id ? editingNode.status : node.status} onChange={e => setEditingNode(editingNode && editingNode.id === node.id ? { ...editingNode, status: e.target.value as any } : node)}>
                  <option value="ONLINE">ONLINE</option>
                  <option value="OFFLINE">OFFLINE</option>
                  <option value="TRANSFERRING">TRANSFERRING</option>
                  <option value="COMPROMISED">COMPROMISED</option>
                </select>
              </label>
              <button onClick={saveNode}>Save</button>
            </div>
          </div>
        );
      })}
      {/* Node log windows */}
      {logWindows.map(winId => (
        <div className="ldp-window" key={winId+"-log"} style={{ left: 60, top: 60 + 40*logWindows.indexOf(winId) }}>
          <div className="window-header">
            <span>Log {nodes.find(n => n.id === winId)?.name}</span>
            <button className="close-btn" onClick={() => closeLogWindow(winId)}>×</button>
          </div>
          <div className="window-body">
            <div style={{fontSize:13, color:'#333'}}>
              <ul>
                <li>2025-12-27 10:00:01 - File upload - OK</li>
                <li>2025-12-27 10:01:12 - Download - OK</li>
                <li>2025-12-27 10:02:33 - Permissions changed - OK</li>
                <li>2025-12-27 10:03:44 - Schedule updated - OK</li>
              </ul>
            </div>
          </div>
        </div>
      ))}
      {/* Node file windows */}
      {fileWindows.map(winId => (
        <div className="ldp-window" key={winId+"-file"} style={{ left: 380, top: 60 + 40*fileWindows.indexOf(winId) }}>
          <div className="window-header">
            <span>File {nodes.find(n => n.id === winId)?.name}</span>
            <button className="close-btn" onClick={() => closeFileWindow(winId)}>×</button>
          </div>
          <div className="window-body" onDragOver={e => e.preventDefault()} onDrop={e => handleFileDrop(winId, e)}>
            <div style={{fontSize:13, color:'#333'}}>
              <input type="file" multiple style={{marginBottom:8}} onChange={e => handleFileUpload(winId, e.target.files)} />
              <div style={{marginBottom:8}}>Drop files here to upload</div>
              <div>Uploaded files:</div>
              <ul>
                {(fileList[winId]||[]).map(fname => (
                  <li key={fname}>
                    {fname} <button className="node-btn" onClick={() => handleFileDownload(winId, fname)}>Download</button>
                    <select style={{marginLeft:8}} value={permMap[winId]?.[fname]||'rw'} onChange={e => handlePermChange(winId, fname, e.target.value)}>
                      <option value="rw">rw</option>
                      <option value="r">r</option>
                      <option value="none">none</option>
                    </select>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      ))}
      {/* Confirmation popup */}
      {confirm && (
        <div className="connect-modal">
          <div>{confirm.msg}</div>
          <button className="node-btn" onClick={() => { confirm.onYes(); }}>Yes</button>
          <button className="cancel-btn" onClick={() => setConfirm(null)}>No</button>
        </div>
      )}
      {/* Alert window */}
      {alertMsg && (
        <div className="connect-modal">
          <div>{alertMsg}</div>
          <button className="node-btn" onClick={() => setAlertMsg(null)}>OK</button>
        </div>
      )}
      {/* Click a node in connect mode to create a connection */}
      {connectMode && nodes.map(node => node.id !== connectMode && (
        <div
          key={node.id+"-connect"}
          className="ldp-node connect-target"
          style={{ left: node.x, top: node.y, border: '2px dashed #0078d4', pointerEvents: 'auto', zIndex: 1000 }}
          onClick={() => finishConnect(node.id)}
        >
          <div className="node-title">{node.name}</div>
        </div>
      ))}
      {/* Node users window */}
      {userWin.map(winId => (
        <div className="ldp-window" key={winId+"-user"} style={{ left: 700, top: 60 + 40*userWin.indexOf(winId) }}>
          <div className="window-header">
            <span>Users {nodes.find(n => n.id === winId)?.name}</span>
            <button className="close-btn" onClick={() => closeUserWin(winId)}>×</button>
          </div>
          <div className="window-body">
            <div>Registered users:</div>
            <ul>{(userMap[winId]||[]).map(u => <li key={u}>{u}</li>)}</ul>
            <input type="text" placeholder="New user" id={winId+"-user-input"} />
            <button className="node-btn" onClick={() => {
              const v = (document.getElementById(winId+"-user-input") as HTMLInputElement)?.value;
              if (v) addUser(winId, v);
            }}>Add</button>
          </div>
        </div>
      ))}
      {/* Node scheduler window */}
      {schedWin.map(winId => (
        <div className="ldp-window" key={winId+"-sched"} style={{ left: 1020, top: 60 + 40*schedWin.indexOf(winId) }}>
          <div className="window-header">
            <span>Scheduler {nodes.find(n => n.id === winId)?.name}</span>
            <button className="close-btn" onClick={() => closeSchedWin(winId)}>×</button>
          </div>
          <div className="window-body">
            <div>Cron:</div>
            <input type="text" value={scheduler[winId]||''} onChange={e => setNodeSchedule(winId, e.target.value)} placeholder="e.g. 0 23 * * *" />
          </div>
        </div>
      ))}
      {/* Node bandwidth window */}
      {bandWin.map(winId => (
        <div className="ldp-window" key={winId+"-band"} style={{ left: 1340, top: 60 + 40*bandWin.indexOf(winId) }}>
          <div className="window-header">
            <span>Bandwidth {nodes.find(n => n.id === winId)?.name}</span>
            <button className="close-btn" onClick={() => closeBandWin(winId)}>×</button>
          </div>
          <div className="window-body">
            <div>Current throughput:</div>
            <div style={{fontWeight:'bold', fontSize:18}}>{bandwidth[winId]||0} MB/s</div>
            <button className="node-btn" onClick={() => setBandwidth(bw => ({ ...bw, [winId]: Math.floor(Math.random()*100) }))}>Simulate</button>
          </div>
        </div>
      ))}
    </div>
  );
};

export default LDPDesktop;
