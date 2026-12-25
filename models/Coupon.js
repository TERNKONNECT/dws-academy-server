import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";
import User from "./User.js";

/**
 * Sponsor codes (Esther, 25 December 2026): a partner or sponsor pays the team,
 * the team makes a code in the admin, and the sponsored people enter it to join
 * for free. Each code has a number of seats and can end on a date.
 */
const Coupon = sequelize.define(
  "Coupon",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    code: { type: DataTypes.STRING, allowNull: false, unique: true },
    sponsor: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    // What the code opens: "programme" (with programmeSlug), "course" (with courseId),
    // or "starter": the person chooses any 3 courses (the Starter package).
    appliesTo: { type: DataTypes.STRING, allowNull: false, defaultValue: "programme" },
    programmeSlug: { type: DataTypes.STRING, allowNull: true },
    courseId: { type: DataTypes.UUID, allowNull: true },
    courseChoices: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 3 },
    seats: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    used: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    expiresAt: { type: DataTypes.DATE, allowNull: true },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    note: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
  },
  { tableName: "coupons", timestamps: true },
);

export const CouponRedemption = sequelize.define(
  "CouponRedemption",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    couponId: { type: DataTypes.UUID, allowNull: false },
    userId: { type: DataTypes.UUID, allowNull: false },
  },
  {
    tableName: "coupon_redemptions",
    timestamps: true,
    indexes: [{ unique: true, fields: ["couponId", "userId"] }],
  },
);

Coupon.hasMany(CouponRedemption, { foreignKey: "couponId", onDelete: "CASCADE" });
CouponRedemption.belongsTo(Coupon, { foreignKey: "couponId" });
CouponRedemption.belongsTo(User, { foreignKey: "userId" });

export default Coupon;
