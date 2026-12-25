import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";

/**
 * A sponsor paying for places straight from the Partner with us page (Esther,
 * 25 December 2026). Once paid, a sponsor code with that many places is made and
 * emailed to them to share with their people.
 */
const SponsorOrder = sequelize.define(
  "SponsorOrder",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    reference: { type: DataTypes.STRING, allowNull: false, unique: true },
    package: { type: DataTypes.STRING, allowNull: false }, // starter | hybrid-3-month | professional-year
    seats: { type: DataTypes.INTEGER, allowNull: false },
    pricePerSeat: { type: DataTypes.INTEGER, allowNull: false },
    amount: { type: DataTypes.INTEGER, allowNull: false },
    organisation: { type: DataTypes.STRING, allowNull: false },
    contactName: { type: DataTypes.STRING, allowNull: false },
    email: { type: DataTypes.STRING, allowNull: false },
    phone: { type: DataTypes.STRING, allowNull: false },
    status: { type: DataTypes.STRING, allowNull: false, defaultValue: "pending" }, // pending | paid | failed
    channel: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    paidAt: { type: DataTypes.DATE, allowNull: true },
    couponId: { type: DataTypes.UUID, allowNull: true },
  },
  { tableName: "sponsor_orders", timestamps: true },
);

export default SponsorOrder;
