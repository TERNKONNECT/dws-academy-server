import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";

/**
 * Someone who paid by bank transfer (because Paystack did not work for them) and
 * sent us their receipt from the Join page. The team checks the money arrived,
 * then clicks Approve, which onboards them exactly like a Paystack payment.
 */
const TransferClaim = sequelize.define(
  "TransferClaim",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    name: { type: DataTypes.STRING, allowNull: false },
    email: { type: DataTypes.STRING, allowNull: false },
    phone: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    /** "programme", "course" or "book". */
    payingFor: { type: DataTypes.STRING, allowNull: false, defaultValue: "programme" },
    programmeSlug: { type: DataTypes.STRING, allowNull: true },
    courseId: { type: DataTypes.UUID, allowNull: true },
    /** Every course paid for on this receipt (one receipt can cover several courses). */
    courseIds: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    /**
     * When someone sponsors other people: each person's { name, email, phone }.
     * Empty means the payment is for the payer.
     */
    people: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    /** For the book: how many copies, and where to send them. */
    bookQuantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    deliveryDetails: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    /** For the programme: "full" or "instalment", as the payer chose it. */
    option: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    // Sponsorship paid by transfer (Partner with us page): package, places, organisation.
    sponsorPackage: { type: DataTypes.STRING, allowNull: true },
    seats: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    organisation: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    amount: { type: DataTypes.INTEGER, allowNull: false },
    paidOn: { type: DataTypes.DATEONLY, allowNull: true },
    note: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    receiptUrl: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    receiptFileId: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    /** "pending", "approved" or "rejected". */
    status: { type: DataTypes.STRING, allowNull: false, defaultValue: "pending" },
    reviewedBy: { type: DataTypes.UUID, allowNull: true },
    reviewedAt: { type: DataTypes.DATE, allowNull: true },
    reviewNote: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
  },
  { tableName: "transfer_claims", timestamps: true },
);

export default TransferClaim;
