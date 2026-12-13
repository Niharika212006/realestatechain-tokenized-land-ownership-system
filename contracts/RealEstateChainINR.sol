// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title RealEstateChainINR
 * @notice Sovereign Indian Land Registry NFT (ERC-721 style) with
 *         Encumbrance/Lien Locks, Trustless INR Escrow Settlement Metadata,
 *         and Fractional Co-Ownership Shares.
 */
contract RealEstateChainINR {
    string public constant name = "BhoomiChain India Land Token";
    string public constant symbol = "BHOOMI";
    address public registrarAdmin;

    struct LandParcel {
        uint256 tokenId;
        string surveyNumber;
        string stateCode;
        uint256 areaSqFt;
        uint256 valuationINR;
        bytes32 documentRootHash;
        bool isEncumbered;
        string encumbranceReason;
        bool fractionalized;
        uint256 totalShares;
    }

    struct EscrowDeal {
        uint256 tokenId;
        address seller;
        address buyer;
        uint256 priceINR;
        uint256 stampDutyINR;
        bool verifiedCleanEC;
        bool active;
    }

    uint256 private _totalSupply;
    mapping(uint256 => address) private _owners;
    mapping(address => uint256) private _balances;
    mapping(uint256 => LandParcel) public parcels;
    mapping(uint256 => EscrowDeal) public escrows;
    mapping(uint256 => mapping(address => uint256)) public fractionalShares;
    mapping(address => bool) public authorizedVerifiers;

    event ParcelMinted(uint256 indexed tokenId, address indexed owner, string surveyNumber, uint256 valuationINR);
    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event EncumbranceUpdated(uint256 indexed tokenId, bool encumbered, string reason);
    event Fractionalized(uint256 indexed tokenId, uint256 totalShares);
    event EscrowCreated(uint256 indexed tokenId, address indexed buyer, uint256 priceINR);
    event EscrowSettled(uint256 indexed tokenId, address indexed seller, address indexed buyer, uint256 priceINR);

    modifier onlyRegistrar() {
        require(msg.sender == registrarAdmin, "Only Registrar Admin");
        _;
    }

    modifier onlyVerifierOrRegistrar() {
        require(msg.sender == registrarAdmin || authorizedVerifiers[msg.sender], "Unauthorized verifier");
        _;
    }

    constructor() {
        registrarAdmin = msg.sender;
        authorizedVerifiers[msg.sender] = true;
    }

    function setVerifier(address verifier, bool status) external onlyRegistrar {
        authorizedVerifiers[verifier] = status;
    }

    function totalSupply() external view returns (uint256) {
        return _totalSupply;
    }

    function ownerOf(uint256 tokenId) public view returns (address) {
        address owner = _owners[tokenId];
        require(owner != address(0), "Token does not exist");
        return owner;
    }

    function mint(address to, uint256 tokenId) external onlyRegistrar {
        mintParcel(to, tokenId, "SURVEY-UNSET", "MH", 1000, 1000000, bytes32(0));
    }

    function mintParcel(
        address to,
        uint256 tokenId,
        string memory surveyNumber,
        string memory stateCode,
        uint256 areaSqFt,
        uint256 valuationINR,
        bytes32 documentRootHash
    ) public onlyRegistrar {
        require(to != address(0), "Invalid owner");
        require(_owners[tokenId] == address(0), "Token already minted");

        _owners[tokenId] = to;
        _balances[to] += 1;
        _totalSupply += 1;

        parcels[tokenId] = LandParcel({
            tokenId: tokenId,
            surveyNumber: surveyNumber,
            stateCode: stateCode,
            areaSqFt: areaSqFt,
            valuationINR: valuationINR,
            documentRootHash: documentRootHash,
            isEncumbered: false,
            encumbranceReason: "",
            fractionalized: false,
            totalShares: 0
        });

        emit ParcelMinted(tokenId, to, surveyNumber, valuationINR);
        emit Transfer(address(0), to, tokenId);
    }

    function setEncumbrance(uint256 tokenId, bool encumbered, string calldata reason) external onlyVerifierOrRegistrar {
        require(_owners[tokenId] != address(0), "Token does not exist");
        parcels[tokenId].isEncumbered = encumbered;
        parcels[tokenId].encumbranceReason = reason;
        emit EncumbranceUpdated(tokenId, encumbered, reason);
    }

    function transferFrom(address from, address to, uint256 tokenId) public {
        require(ownerOf(tokenId) == from, "Not owner");
        require(msg.sender == from || msg.sender == registrarAdmin, "Not authorized");
        require(to != address(0), "Zero address");
        require(!parcels[tokenId].isEncumbered, "Parcel locked by active lien/dispute");
        require(!parcels[tokenId].fractionalized, "Cannot transfer whole NFT while fractionalized");

        _owners[tokenId] = to;
        _balances[from] -= 1;
        _balances[to] += 1;

        emit Transfer(from, to, tokenId);
    }

    function initiateEscrow(uint256 tokenId, address buyer, uint256 priceINR, uint256 stampDutyINR) external {
        address seller = ownerOf(tokenId);
        require(msg.sender == seller || msg.sender == registrarAdmin, "Only seller or registrar");
        require(!parcels[tokenId].isEncumbered, "Parcel has active encumbrance");
        require(!escrows[tokenId].active, "Escrow already active");

        escrows[tokenId] = EscrowDeal({
            tokenId: tokenId,
            seller: seller,
            buyer: buyer,
            priceINR: priceINR,
            stampDutyINR: stampDutyINR,
            verifiedCleanEC: false,
            active: true
        });

        emit EscrowCreated(tokenId, buyer, priceINR);
    }

    function settleEscrow(uint256 tokenId) external onlyVerifierOrRegistrar {
        EscrowDeal storage deal = escrows[tokenId];
        require(deal.active, "No active escrow");
        require(!parcels[tokenId].isEncumbered, "Parcel encumbered");

        deal.verifiedCleanEC = true;
        deal.active = false;

        _owners[tokenId] = deal.buyer;
        _balances[deal.seller] -= 1;
        _balances[deal.buyer] += 1;

        emit Transfer(deal.seller, deal.buyer, tokenId);
        emit EscrowSettled(tokenId, deal.seller, deal.buyer, deal.priceINR);
    }
}
