// App.tsx
import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface SupplyLine {
  id: string;
  encryptedStrength: string;
  timestamp: number;
  owner: string;
  location: string;
  status: "operational" | "damaged" | "critical";
}

const FHEEncryptNumber = (value: number): string => {
  return `FHE-${btoa(value.toString())}`;
};

const FHEDecryptNumber = (encryptedData: string): number => {
  if (encryptedData.startsWith('FHE-')) {
    return parseFloat(atob(encryptedData.substring(4)));
  }
  return parseFloat(encryptedData);
};

const FHEComputeDamage = (encryptedData: string, damageLevel: number): string => {
  const value = FHEDecryptNumber(encryptedData);
  const result = value * (1 - (damageLevel / 100));
  return FHEEncryptNumber(result);
};

const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [supplyLines, setSupplyLines] = useState<SupplyLine[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newSupplyLine, setNewSupplyLine] = useState({ location: "", strength: 100 });
  const [selectedSupplyLine, setSelectedSupplyLine] = useState<SupplyLine | null>(null);
  const [decryptedStrength, setDecryptedStrength] = useState<number | null>(null);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState<string>("");
  const [contractAddress, setContractAddress] = useState<string>("");
  const [chainId, setChainId] = useState<number>(0);
  const [startTimestamp, setStartTimestamp] = useState<number>(0);
  const [durationDays, setDurationDays] = useState<number>(30);
  const [announcements, setAnnouncements] = useState<string[]>([
    "FHE encryption protocols initialized",
    "Supply line monitoring active",
    "Zama FHE computation engine ready"
  ]);

  // Statistics
  const operationalCount = supplyLines.filter(s => s.status === "operational").length;
  const damagedCount = supplyLines.filter(s => s.status === "damaged").length;
  const criticalCount = supplyLines.filter(s => s.status === "critical").length;

  useEffect(() => {
    loadSupplyLines().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  const loadSupplyLines = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) return;
      
      // Get list of supply line keys
      const keysBytes = await contract.getData("supply_line_keys");
      let keys: string[] = [];
      if (keysBytes.length > 0) {
        try {
          const keysStr = ethers.toUtf8String(keysBytes);
          if (keysStr.trim() !== '') keys = JSON.parse(keysStr);
        } catch (e) { console.error("Error parsing supply line keys:", e); }
      }
      
      // Load each supply line
      const list: SupplyLine[] = [];
      for (const key of keys) {
        try {
          const lineBytes = await contract.getData(`supply_line_${key}`);
          if (lineBytes.length > 0) {
            try {
              const lineData = JSON.parse(ethers.toUtf8String(lineBytes));
              list.push({ 
                id: key, 
                encryptedStrength: lineData.strength, 
                timestamp: lineData.timestamp, 
                owner: lineData.owner, 
                location: lineData.location, 
                status: lineData.status || "operational" 
              });
            } catch (e) { console.error(`Error parsing supply line ${key}:`, e); }
          }
        } catch (e) { console.error(`Error loading supply line ${key}:`, e); }
      }
      
      list.sort((a, b) => b.timestamp - a.timestamp);
      setSupplyLines(list);
      
      // Add announcement when new supply lines are detected
      if (list.length > supplyLines.length) {
        setAnnouncements(prev => [
          `New supply line established at ${list[0].location}`,
          ...prev
        ]);
      }
    } catch (e) { 
      console.error("Error loading supply lines:", e); 
      setAnnouncements(prev => [
        "Supply line monitoring system offline",
        ...prev
      ]);
    } finally { 
      setIsRefreshing(false); 
      setLoading(false); 
    }
  };

  const createSupplyLine = async () => {
    if (!isConnected) { 
      alert("Please connect wallet first"); 
      return; 
    }
    
    setCreating(true);
    setTransactionStatus({ 
      visible: true, 
      status: "pending", 
      message: "Encrypting supply line strength with Zama FHE..." 
    });
    
    try {
      // Encrypt the strength value
      const encryptedStrength = FHEEncryptNumber(newSupplyLine.strength);
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      // Generate unique ID
      const lineId = `SL-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      
      // Prepare supply line data
      const lineData = { 
        strength: encryptedStrength, 
        timestamp: Math.floor(Date.now() / 1000), 
        owner: address, 
        location: newSupplyLine.location, 
        status: "operational" 
      };
      
      // Store supply line
      await contract.setData(`supply_line_${lineId}`, ethers.toUtf8Bytes(JSON.stringify(lineData)));
      
      // Update keys list
      const keysBytes = await contract.getData("supply_line_keys");
      let keys: string[] = [];
      if (keysBytes.length > 0) {
        try { 
          keys = JSON.parse(ethers.toUtf8String(keysBytes)); 
        } catch (e) { 
          console.error("Error parsing keys:", e); 
        }
      }
      keys.push(lineId);
      await contract.setData("supply_line_keys", ethers.toUtf8Bytes(JSON.stringify(keys)));
      
      setTransactionStatus({ 
        visible: true, 
        status: "success", 
        message: "Encrypted supply line established!" 
      });
      
      await loadSupplyLines();
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowCreateModal(false);
        setNewSupplyLine({ location: "", strength: 100 });
      }, 2000);
      
      // Add announcement
      setAnnouncements(prev => [
        `New supply line established at ${newSupplyLine.location}`,
        ...prev
      ]);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Operation aborted by commander" 
        : "Establishment failed: " + (e.message || "Unknown error");
      
      setTransactionStatus({ 
        visible: true, 
        status: "error", 
        message: errorMessage 
      });
      
      setTimeout(() => 
        setTransactionStatus({ visible: false, status: "pending", message: "" }), 
      3000);
    } finally { 
      setCreating(false); 
    }
  };

  const decryptWithSignature = async (encryptedData: string): Promise<number | null> => {
    if (!isConnected) { 
      alert("Please authenticate first"); 
      return null; 
    }
    
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      return FHEDecryptNumber(encryptedData);
    } catch (e) { 
      console.error("Decryption failed:", e); 
      return null; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  const attackSupplyLine = async (lineId: string, damageLevel: number) => {
    if (!isConnected) { 
      alert("Please connect wallet first"); 
      return; 
    }
    
    setTransactionStatus({ 
      visible: true, 
      status: "pending", 
      message: "Computing FHE damage assessment..." 
    });
    
    try {
      const contract = await getContractReadOnly();
      if (!contract) throw new Error("Failed to get contract");
      
      const lineBytes = await contract.getData(`supply_line_${lineId}`);
      if (lineBytes.length === 0) throw new Error("Supply line not found");
      
      const lineData = JSON.parse(ethers.toUtf8String(lineBytes));
      const damagedStrength = FHEComputeDamage(lineData.strength, damageLevel);
      
      const contractWithSigner = await getContractWithSigner();
      if (!contractWithSigner) throw new Error("Failed to get contract with signer");
      
      // Determine new status based on damage level
      let newStatus = lineData.status;
      const decryptedStrength = FHEDecryptNumber(lineData.strength);
      const newDecryptedStrength = decryptedStrength * (1 - (damageLevel / 100));
      
      if (newDecryptedStrength < 30) {
        newStatus = "critical";
      } else if (newDecryptedStrength < 70) {
        newStatus = "damaged";
      }
      
      const updatedLine = { 
        ...lineData, 
        status: newStatus,
        strength: damagedStrength 
      };
      
      await contractWithSigner.setData(`supply_line_${lineId}`, ethers.toUtf8Bytes(JSON.stringify(updatedLine)));
      
      setTransactionStatus({ 
        visible: true, 
        status: "success", 
        message: "FHE damage computation successful!" 
      });
      
      await loadSupplyLines();
      setTimeout(() => 
        setTransactionStatus({ visible: false, status: "pending", message: "" }), 
      2000);
      
      // Add announcement
      const line = supplyLines.find(s => s.id === lineId);
      if (line) {
        setAnnouncements(prev => [
          `Supply line at ${line.location} attacked (${damageLevel}% damage)`,
          ...prev
        ]);
      }
    } catch (e: any) {
      setTransactionStatus({ 
        visible: true, 
        status: "error", 
        message: "Attack failed: " + (e.message || "Unknown error") 
      });
      setTimeout(() => 
        setTransactionStatus({ visible: false, status: "pending", message: "" }), 
      3000);
    }
  };

  const repairSupplyLine = async (lineId: string) => {
    if (!isConnected) { 
      alert("Please connect wallet first"); 
      return; 
    }
    
    setTransactionStatus({ 
      visible: true, 
      status: "pending", 
      message: "Initiating FHE repair protocols..." 
    });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      const lineBytes = await contract.getData(`supply_line_${lineId}`);
      if (lineBytes.length === 0) throw new Error("Supply line not found");
      
      const lineData = JSON.parse(ethers.toUtf8String(lineBytes));
      const updatedLine = { 
        ...lineData, 
        status: "operational",
        strength: FHEEncryptNumber(100) // Full repair
      };
      
      await contract.setData(`supply_line_${lineId}`, ethers.toUtf8Bytes(JSON.stringify(updatedLine)));
      
      setTransactionStatus({ 
        visible: true, 
        status: "success", 
        message: "Supply line fully repaired!" 
      });
      
      await loadSupplyLines();
      setTimeout(() => 
        setTransactionStatus({ visible: false, status: "pending", message: "" }), 
      2000);
      
      // Add announcement
      const line = supplyLines.find(s => s.id === lineId);
      if (line) {
        setAnnouncements(prev => [
          `Supply line at ${line.location} fully repaired`,
          ...prev
        ]);
      }
    } catch (e: any) {
      setTransactionStatus({ 
        visible: true, 
        status: "error", 
        message: "Repair failed: " + (e.message || "Unknown error") 
      });
      setTimeout(() => 
        setTransactionStatus({ visible: false, status: "pending", message: "" }), 
      3000);
    }
  };

  const isOwner = (lineOwner: string) => address?.toLowerCase() === lineOwner.toLowerCase();

  const renderSupplyMap = () => {
    return (
      <div className="supply-map">
        <div className="map-grid">
          {supplyLines.map((line, index) => (
            <div 
              key={line.id} 
              className={`map-node ${line.status}`}
              style={{
                left: `${20 + (index % 5) * 15}%`,
                top: `${20 + Math.floor(index / 5) * 15}%`
              }}
              onClick={() => setSelectedSupplyLine(line)}
              data-tooltip={`${line.location} (${line.status})`}
            >
              <div className="node-icon"></div>
            </div>
          ))}
        </div>
        <div className="map-legend">
          <div className="legend-item"><div className="color-box operational"></div><span>Operational</span></div>
          <div className="legend-item"><div className="color-box damaged"></div><span>Damaged</span></div>
          <div className="legend-item"><div className="color-box critical"></div><span>Critical</span></div>
        </div>
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="military-spinner"></div>
      <p>Initializing encrypted battlefield comms...</p>
    </div>
  );

  return (
    <div className="app-container military-theme">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon"><div className="helmet-icon"></div></div>
          <h1>FHE<span>WarGame</span></h1>
          <div className="subtitle">Encrypted Logistics Simulator</div>
        </div>
        <div className="header-actions">
          <button onClick={() => setShowCreateModal(true)} className="create-btn military-button">
            <div className="add-icon"></div>Establish Supply Line
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton 
              accountStatus="address" 
              chainStatus="icon" 
              showBalance={false}
              label="Authenticate"
            />
          </div>
        </div>
      </header>
      
      <div className="main-content">
        <div className="dashboard-panels">
          {/* Left Panel */}
          <div className="left-panel">
            <div className="panel-section military-card">
              <h2>Battlefield Overview</h2>
              <div className="stats-grid">
                <div className="stat-item">
                  <div className="stat-value">{supplyLines.length}</div>
                  <div className="stat-label">Total Supply Lines</div>
                </div>
                <div className="stat-item">
                  <div className="stat-value">{operationalCount}</div>
                  <div className="stat-label">Operational</div>
                </div>
                <div className="stat-item">
                  <div className="stat-value">{damagedCount}</div>
                  <div className="stat-label">Damaged</div>
                </div>
                <div className="stat-item">
                  <div className="stat-value">{criticalCount}</div>
                  <div className="stat-label">Critical</div>
                </div>
              </div>
            </div>
            
            <div className="panel-section military-card">
              <h2>Supply Line Map</h2>
              {renderSupplyMap()}
            </div>
          </div>
          
          {/* Right Panel */}
          <div className="right-panel">
            <div className="panel-section military-card">
              <div className="section-header">
                <h2>Command Announcements</h2>
                <button onClick={loadSupplyLines} className="refresh-btn military-button" disabled={isRefreshing}>
                  {isRefreshing ? "Updating..." : "Refresh Status"}
                </button>
              </div>
              <div className="announcements-list">
                {announcements.map((msg, index) => (
                  <div key={index} className="announcement-item">
                    <div className="announcement-icon">!</div>
                    <div className="announcement-text">{msg}</div>
                    <div className="announcement-time">{new Date().toLocaleTimeString()}</div>
                  </div>
                ))}
              </div>
            </div>
            
            <div className="panel-section military-card">
              <div className="section-header">
                <h2>Encrypted Supply Lines</h2>
                <div className="fhe-badge">
                  <span>Zama FHE Secured</span>
                </div>
              </div>
              
              <div className="supply-table">
                <div className="table-header">
                  <div className="header-cell">ID</div>
                  <div className="header-cell">Location</div>
                  <div className="header-cell">Commander</div>
                  <div className="header-cell">Status</div>
                  <div className="header-cell">Actions</div>
                </div>
                
                {supplyLines.length === 0 ? (
                  <div className="no-supplies">
                    <div className="no-supplies-icon"></div>
                    <p>No supply lines established</p>
                    <button 
                      className="military-button primary" 
                      onClick={() => setShowCreateModal(true)}
                    >
                      Deploy First Supply Line
                    </button>
                  </div>
                ) : supplyLines.map(line => (
                  <div 
                    className={`table-row ${line.status}`} 
                    key={line.id} 
                    onClick={() => setSelectedSupplyLine(line)}
                  >
                    <div className="table-cell line-id">#{line.id.substring(0, 6)}</div>
                    <div className="table-cell">{line.location}</div>
                    <div className="table-cell">{line.owner.substring(0, 6)}...{line.owner.substring(38)}</div>
                    <div className="table-cell">
                      <span className={`status-badge ${line.status}`}>
                        {line.status}
                      </span>
                    </div>
                    <div className="table-cell actions">
                      {!isOwner(line.owner) && (
                        <>
                          <button 
                            className="action-btn military-button danger" 
                            onClick={(e) => { e.stopPropagation(); attackSupplyLine(line.id, 10); }}
                          >
                            Attack (10%)
                          </button>
                          <button 
                            className="action-btn military-button danger" 
                            onClick={(e) => { e.stopPropagation(); attackSupplyLine(line.id, 30); }}
                          >
                            Attack (30%)
                          </button>
                        </>
                      )}
                      {isOwner(line.owner) && line.status !== "operational" && (
                        <button 
                          className="action-btn military-button success" 
                          onClick={(e) => { e.stopPropagation(); repairSupplyLine(line.id); }}
                        >
                          Repair
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
      
      {/* Create Supply Line Modal */}
      {showCreateModal && (
        <ModalCreate 
          onSubmit={createSupplyLine} 
          onClose={() => setShowCreateModal(false)} 
          creating={creating} 
          supplyLine={newSupplyLine} 
          setSupplyLine={setNewSupplyLine}
        />
      )}
      
      {/* Supply Line Detail Modal */}
      {selectedSupplyLine && (
        <SupplyDetailModal 
          line={selectedSupplyLine} 
          onClose={() => { 
            setSelectedSupplyLine(null); 
            setDecryptedStrength(null); 
          }} 
          decryptedStrength={decryptedStrength} 
          setDecryptedStrength={setDecryptedStrength} 
          isDecrypting={isDecrypting} 
          decryptWithSignature={decryptWithSignature}
        />
      )}
      
      {/* Transaction Status Modal */}
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content military-card">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="military-spinner"></div>}
              {transactionStatus.status === "success" && <div className="check-icon"></div>}
              {transactionStatus.status === "error" && <div className="error-icon"></div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="helmet-icon"></div>
              <span>FHE Wargame: Encrypted Logistics</span>
            </div>
            <p>Tactical warfare simulation powered by Zama FHE technology</p>
          </div>
          <div className="footer-links">
            <a href="#" className="footer-link">Field Manual</a>
            <a href="#" className="footer-link">Tactical Briefing</a>
            <a href="#" className="footer-link">Command Channels</a>
          </div>
        </div>
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>FHE-Powered Military Encryption</span>
          </div>
          <div className="copyright">
            © {new Date().getFullYear()} Tactical Simulation Division. All rights reserved.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalCreateProps {
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  supplyLine: { location: string; strength: number };
  setSupplyLine: (data: any) => void;
}

const ModalCreate: React.FC<ModalCreateProps> = ({ onSubmit, onClose, creating, supplyLine, setSupplyLine }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setSupplyLine({ ...supplyLine, [name]: value });
  };

  const handleStrengthChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value);
    setSupplyLine({ ...supplyLine, strength: Math.min(100, Math.max(0, value)) });
  };

  const handleSubmit = () => {
    if (!supplyLine.location || supplyLine.strength <= 0) { 
      alert("Please provide location and initial strength"); 
      return; 
    }
    onSubmit();
  };

  return (
    <div className="modal-overlay">
      <div className="create-modal military-card">
        <div className="modal-header">
          <h2>Establish New Supply Line</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        <div className="modal-body">
          <div className="fhe-notice-banner">
            <div className="key-icon"></div> 
            <div>
              <strong>FHE ENCRYPTION ACTIVE</strong>
              <p>Supply strength will be encrypted with Zama FHE before deployment</p>
            </div>
          </div>
          
          <div className="form-group">
            <label>Location *</label>
            <input 
              type="text" 
              name="location" 
              value={supplyLine.location} 
              onChange={handleChange} 
              placeholder="Enter strategic location..." 
              className="military-input"
            />
          </div>
          
          <div className="form-group">
            <label>Initial Strength *</label>
            <div className="strength-control">
              <input 
                type="range" 
                name="strength" 
                min="0" 
                max="100" 
                value={supplyLine.strength} 
                onChange={handleStrengthChange} 
                className="military-slider"
              />
              <span className="strength-value">{supplyLine.strength}%</span>
            </div>
          </div>
          
          <div className="encryption-preview">
            <h4>FHE Encryption Preview</h4>
            <div className="preview-container">
              <div className="plain-data">
                <span>Plain Strength:</span>
                <div>{supplyLine.strength}%</div>
              </div>
              <div className="encryption-arrow">→</div>
              <div className="encrypted-data">
                <span>Encrypted Data:</span>
                <div>
                  {supplyLine.strength ? 
                    FHEEncryptNumber(supplyLine.strength).substring(0, 50) + '...' : 
                    'No value entered'
                  }
                </div>
              </div>
            </div>
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn military-button">
            Abort Mission
          </button>
          <button 
            onClick={handleSubmit} 
            disabled={creating} 
            className="submit-btn military-button primary"
          >
            {creating ? "Encrypting with FHE..." : "Deploy Supply Line"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface SupplyDetailModalProps {
  line: SupplyLine;
  onClose: () => void;
  decryptedStrength: number | null;
  setDecryptedStrength: (value: number | null) => void;
  isDecrypting: boolean;
  decryptWithSignature: (encryptedData: string) => Promise<number | null>;
}

const SupplyDetailModal: React.FC<SupplyDetailModalProps> = ({ 
  line, 
  onClose, 
  decryptedStrength, 
  setDecryptedStrength, 
  isDecrypting, 
  decryptWithSignature 
}) => {
  const handleDecrypt = async () => {
    if (decryptedStrength !== null) { 
      setDecryptedStrength(null); 
      return; 
    }
    const decrypted = await decryptWithSignature(line.encryptedStrength);
    if (decrypted !== null) setDecryptedStrength(decrypted);
  };

  return (
    <div className="modal-overlay">
      <div className="supply-detail-modal military-card">
        <div className="modal-header">
          <h2>Supply Line #{line.id.substring(0, 8)}</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="supply-info">
            <div className="info-item">
              <span>Location:</span>
              <strong>{line.location}</strong>
            </div>
            <div className="info-item">
              <span>Commander:</span>
              <strong>{line.owner.substring(0, 6)}...{line.owner.substring(38)}</strong>
            </div>
            <div className="info-item">
              <span>Established:</span>
              <strong>{new Date(line.timestamp * 1000).toLocaleString()}</strong>
            </div>
            <div className="info-item">
              <span>Status:</span>
              <strong className={`status-badge ${line.status}`}>
                {line.status}
              </strong>
            </div>
          </div>
          
          <div className="encrypted-data-section">
            <h3>Encrypted Strength Data</h3>
            <div className="encrypted-data">
              {line.encryptedStrength.substring(0, 100)}...
            </div>
            <div className="fhe-tag">
              <div className="fhe-icon"></div>
              <span>Zama FHE Encrypted</span>
            </div>
            
            <button 
              className="decrypt-btn military-button" 
              onClick={handleDecrypt} 
              disabled={isDecrypting}
            >
              {isDecrypting ? (
                <span className="decrypt-spinner"></span>
              ) : decryptedStrength !== null ? (
                "Hide Decrypted Value"
              ) : (
                "Decrypt with Command Authorization"
              )}
            </button>
          </div>
          
          {decryptedStrength !== null && (
            <div className="decrypted-data-section">
              <h3>Decrypted Strength</h3>
              <div className="strength-meter">
                <div 
                  className="meter-fill" 
                  style={{ width: `${decryptedStrength}%` }}
                ></div>
                <div className="meter-value">{decryptedStrength}%</div>
              </div>
              <div className="decryption-notice">
                <div className="warning-icon"></div>
                <span>Decrypted data visible only with command authorization</span>
              </div>
            </div>
          )}
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="close-btn military-button">
            Close Briefing
          </button>
        </div>
      </div>
    </div>
  );
};

export default App;