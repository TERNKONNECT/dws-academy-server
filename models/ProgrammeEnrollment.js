import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";
import User from "./User.js";
import Programme from "./Programme.js";

/**
 * One learner's place on a hybrid programme, and where their payments stand.
 *
 * status:
 *   active  - paid up to date (instalments may still be due)
 *   paused  - an instalment is more than PAUSE_AFTER_DAYS late; unfinished
 *             programme courses are locked until it is paid
 *   paid    - paid in full; everything unlocked, nothing more to collect
 *   cancelled - removed by an admin
 */
const ProgrammeEnrollment = sequelize.define(
  "ProgrammeEnrollment",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    userId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: { model: "users", key: "id" },
    },
    programmeId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: { model: "programmes", key: "id" },
    },
    intake: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    phone: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    // "full" or "instalment": how they chose to pay.
    paymentMode: { type: DataTypes.STRING, allowNull: false, defaultValue: "instalment" },
    status: { type: DataTypes.STRING, allowNull: false, defaultValue: "active" },
    // Whole naira credited towards the programme price (fees excluded).
    amountPaid: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    instalmentsPaid: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    startedAt: { type: DataTypes.DATE, allowNull: true },
    nextDueAt: { type: DataTypes.DATE, allowNull: true },
    pausedAt: { type: DataTypes.DATE, allowNull: true },
    paystackCustomerId: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    // "paystack" or "admin" (enrolled by the team for people who paid before).
    source: { type: DataTypes.STRING, allowNull: false, defaultValue: "paystack" },
    enrolledBy: { type: DataTypes.UUID, allowNull: true },
    notes: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    // Set by the team for learners whose payments they manage by hand: at least this
    // many instalments' worth of modules stay open whatever has been paid.
    instalmentsGranted: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // True when the team manages this learner's payments: no due dates, reminders
    // or automatic pausing.
    manualBilling: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // How modules open (Esther, 28 December 2026): "sets" opens the programme's
    // instalment sets; "amount" opens one module for every price ÷ 11 paid, in order,
    // skipping modules still coming soon. "amount" is only for learners the team
    // manages (manualBilling).
    unlockMode: { type: DataTypes.STRING, allowNull: false, defaultValue: "sets" },
    // Module numbers this learner has ever had open, so a module never closes again
    // when the coming-soon list changes. Cleared only when the team corrects a total.
    modulesOpened: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
    // Delivery details for the free book (12-month learners), as JSON text.
    bookDelivery: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    bookDeliveryAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: "programme_enrollments",
    timestamps: true,
    indexes: [{ unique: true, fields: ["userId", "programmeId"] }],
  },
);

User.hasMany(ProgrammeEnrollment, { foreignKey: "userId", onDelete: "CASCADE" });
ProgrammeEnrollment.belongsTo(User, { foreignKey: "userId" });
Programme.hasMany(ProgrammeEnrollment, { foreignKey: "programmeId", onDelete: "CASCADE" });
ProgrammeEnrollment.belongsTo(Programme, { foreignKey: "programmeId" });

export default ProgrammeEnrollment;
