pragma solidity ^0.8.24;
import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract WargameLogisticsFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    error NotOwner();
    error NotProvider();
    error Paused();
    error InvalidState();
    error CooldownActive();
    error BatchClosed();
    error BatchFull();
    error InvalidBatch();
    error RequestMismatch();

    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event Paused();
    event Unpaused();
    event CooldownUpdated(uint256 newCooldown);
    event BatchOpened(uint256 indexed batchId);
    event BatchClosed(uint256 indexed batchId);
    event SupplyLineSubmitted(address indexed submitter, uint256 indexed batchId);
    event AttackSubmitted(address indexed submitter, uint256 indexed batchId);
    event DecryptionRequested(uint256 indexed requestId, uint256 indexed batchId);
    event DecryptionComplete(uint256 indexed requestId, uint32 totalSupply, uint32 totalDamage);
    event BatchFinalized(uint256 indexed batchId, uint32 totalSupply, uint32 totalDamage);

    bool public paused;
    uint256 public cooldownSeconds;
    uint256 public currentBatchId;
    uint256 public modelVersion;
    mapping(address => bool) public providers;
    mapping(address => uint256) public lastActionAt;
    mapping(uint256 => Batch) public batches;
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    struct Batch {
        bool active;
        uint256 modelVersion;
        euint32 totalEncryptedSupply;
        euint32 totalEncryptedDamage;
        uint256 submissionCount;
        uint256 maxSubmissions;
    }

    struct DecryptionContext {
        uint256 batchId;
        uint256 modelVersion;
        bytes32 stateHash;
        bool processed;
        address requester;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!providers[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    modifier checkCooldown() {
        if (block.timestamp < lastActionAt[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    constructor() {
        owner = msg.sender;
        providers[owner] = true;
        cooldownSeconds = 30;
        modelVersion = 1;
        currentBatchId = 1;
        _openNewBatch();
    }

    function pause() external onlyOwner {
        paused = true;
        emit Paused();
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused();
    }

    function setCooldown(uint256 newCooldown) external onlyOwner {
        cooldownSeconds = newCooldown;
        emit CooldownUpdated(newCooldown);
    }

    function addProvider(address provider) external onlyOwner {
        providers[provider] = true;
        emit ProviderAdded(provider);
    }

    function removeProvider(address provider) external onlyOwner {
        providers[provider] = false;
        emit ProviderRemoved(provider);
    }

    function setMaxSubmissions(uint256 batchId, uint256 maxSubmissions) external onlyOwner {
        if (!batches[batchId].active) revert InvalidBatch();
        batches[batchId].maxSubmissions = maxSubmissions;
    }

    function closeBatch(uint256 batchId) external onlyOwner {
        if (!batches[batchId].active) revert InvalidBatch();
        batches[batchId].active = false;
        emit BatchClosed(batchId);
    }

    function openNewBatch() external onlyOwner {
        _openNewBatch();
    }

    function submitEncryptedSupplyLine(
        euint32 encryptedSupply
    ) external onlyProvider whenNotPaused checkCooldown {
        lastActionAt[msg.sender] = block.timestamp;
        uint256 batchId = currentBatchId;
        Batch storage batch = batches[batchId];
        if (!batch.active) revert BatchClosed();
        if (batch.submissionCount >= batch.maxSubmissions) revert BatchFull();

        _initIfNeeded(batch.totalEncryptedSupply);
        batch.totalEncryptedSupply = FHE.add(batch.totalEncryptedSupply, encryptedSupply);
        batch.submissionCount++;
        emit SupplyLineSubmitted(msg.sender, batchId);
    }

    function submitEncryptedAttack(
        euint32 encryptedDamage
    ) external onlyProvider whenNotPaused checkCooldown {
        lastActionAt[msg.sender] = block.timestamp;
        uint256 batchId = currentBatchId;
        Batch storage batch = batches[batchId];
        if (!batch.active) revert BatchClosed();
        if (batch.submissionCount >= batch.maxSubmissions) revert BatchFull();

        _initIfNeeded(batch.totalEncryptedDamage);
        batch.totalEncryptedDamage = FHE.add(batch.totalEncryptedDamage, encryptedDamage);
        batch.submissionCount++;
        emit AttackSubmitted(msg.sender, batchId);
    }

    function requestBatchDecryption(uint256 batchId) external whenNotPaused checkCooldown {
        lastActionAt[msg.sender] = block.timestamp;
        if (batchId != currentBatchId) revert InvalidBatch();
        Batch storage batch = batches[batchId];
        if (batch.active) revert BatchClosed(); // Must be closed to request decryption

        bytes32[] memory cts = new bytes32[](2);
        cts[0] = FHE.toBytes32(batch.totalEncryptedSupply);
        cts[1] = FHE.toBytes32(batch.totalEncryptedDamage);
        bytes32 stateHash = _hashCiphertexts(cts);

        uint256 requestId = FHE.requestDecryption(cts, this.finalizeBatchDecryption.selector);
        decryptionContexts[requestId] = DecryptionContext({
            batchId: batchId,
            modelVersion: batch.modelVersion,
            stateHash: stateHash,
            processed: false,
            requester: msg.sender
        });
        emit DecryptionRequested(requestId, batchId);
    }

    function finalizeBatchDecryption(
        uint256 requestId,
        bytes memory cleartexts,
        bytes memory proof
    ) public {
        if (decryptionContexts[requestId].processed) revert InvalidState();
        DecryptionContext storage ctx = decryptionContexts[requestId];
        Batch storage batch = batches[ctx.batchId];

        // Rebuild cts from current storage in same order
        bytes32[] memory cts = new bytes32[](2);
        cts[0] = FHE.toBytes32(batch.totalEncryptedSupply);
        cts[1] = FHE.toBytes32(batch.totalEncryptedDamage);
        bytes32 currHash = _hashCiphertexts(cts);

        // Verify state consistency
        if (currHash != ctx.stateHash) revert RequestMismatch();
        if (ctx.modelVersion != batch.modelVersion) revert RequestMismatch();

        // Verify proof
        FHE.checkSignatures(requestId, cleartexts, proof);

        // Decode cleartexts in same order
        (uint32 totalSupply, uint32 totalDamage) = abi.decode(cleartexts, (uint32, uint32));

        // Mark processed and emit
        ctx.processed = true;
        emit DecryptionComplete(requestId, totalSupply, totalDamage);
        emit BatchFinalized(ctx.batchId, totalSupply, totalDamage);
    }

    function _openNewBatch() internal {
        currentBatchId++;
        batches[currentBatchId] = Batch({
            active: true,
            modelVersion: modelVersion,
            totalEncryptedSupply: FHE.asEuint32(0),
            totalEncryptedDamage: FHE.asEuint32(0),
            submissionCount: 0,
            maxSubmissions: 100
        });
        emit BatchOpened(currentBatchId);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded(euint32 x) internal pure returns (euint32) {
        if (!FHE.isInitialized(x)) {
            return FHE.asEuint32(0);
        }
        return x;
    }

    function _requireInitialized(euint32 x, string memory tag) internal pure {
        if (!FHE.isInitialized(x)) {
            revert InvalidState();
        }
    }
}