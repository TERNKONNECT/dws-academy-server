import { DataTypes } from "sequelize";
import bcrypt from "bcryptjs";
import sequelize from "../config/db.js";

const User = sequelize.define(
  "User",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    name: { type: DataTypes.STRING, allowNull: false },
    email: { type: DataTypes.STRING, allowNull: false, unique: true },
    password: { type: DataTypes.STRING, allowNull: false },
    role: {
      type: DataTypes.ENUM("user", "admin", "super-admin", "operator"),
      defaultValue: "user",
    },
    emailVerified: { type: DataTypes.BOOLEAN, defaultValue: false },
    emailVerificationToken: { type: DataTypes.STRING, allowNull: true },
    emailVerificationExpires: { type: DataTypes.DATE, allowNull: true },
    passwordResetOtp: { type: DataTypes.STRING, allowNull: true },
    passwordResetOtpExpires: { type: DataTypes.DATE, allowNull: true },
    // Wrong-code counter for both verification and reset codes. Reset on every new
    // code issued, and on success. Unlike IP rate limiting this survives horizontal
    // scaling, so a six-digit code can't be walked through from many addresses.
    otpAttempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // A code emailed when someone logs in from a new phone or computer (hashed).
    deviceCode: { type: DataTypes.STRING, allowNull: true },
    deviceCodeExpires: { type: DataTypes.DATE, allowNull: true },
    adminInviteToken: { type: DataTypes.STRING, allowNull: true },
    adminInviteExpires: { type: DataTypes.DATE, allowNull: true },
    passwordSetupRequired: { type: DataTypes.BOOLEAN, defaultValue: false },
    title: { type: DataTypes.STRING, defaultValue: "" },
    bio: { type: DataTypes.TEXT, defaultValue: "" },
    avatar: { type: DataTypes.STRING, defaultValue: "" },
    avatarCloudinaryId: { type: DataTypes.STRING, defaultValue: "" },
    isBlocked: { type: DataTypes.BOOLEAN, defaultValue: false },
    deactivatedAt: { type: DataTypes.DATE, allowNull: true },
    // Last time the user made a signed-in request (updated at most hourly). Drives
    // the "we miss you" nudges in services/dailyJob.js.
    lastActiveAt: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: "users", timestamps: true },
);

User.beforeSave(async (user) => {
  if (user.changed("password")) {
    user.password = await bcrypt.hash(user.password, 10);
  }
});

User.prototype.comparePassword = function (plain) {
  return bcrypt.compare(plain, this.password);
};

export default User;

