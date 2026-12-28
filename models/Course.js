import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";
import { slugify } from "../utils/slug.js";

const Course = sequelize.define(
  "Course",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    createdBy: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: "users", key: "id" },
    },
    title: { type: DataTypes.STRING, allowNull: false },
    description: { type: DataTypes.TEXT, defaultValue: "" },
    thumbnail: { type: DataTypes.STRING, defaultValue: "" },
    thumbnailCloudinaryId: { type: DataTypes.STRING, defaultValue: "" },
    introVideoUrl: { type: DataTypes.STRING, defaultValue: "" },
    introVideoCloudinaryId: { type: DataTypes.STRING, defaultValue: "" },
    difficulty: { type: DataTypes.STRING, defaultValue: "Beginner" },
    status: {
      type: DataTypes.ENUM("draft", "published"),
      defaultValue: "draft",
    },
    whatYouLearn: { type: DataTypes.JSONB, defaultValue: [] },
    pricingType: {
      type: DataTypes.ENUM("free", "paid"),
      allowNull: false,
      defaultValue: "free",
    },
    price: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    currency: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: "NGN",
    },
    // Which of the 11 programme modules (1-11) this course is, for the hybrid
    // programmes. Null means the course is sold on its own only.
    programmeModule: { type: DataTypes.INTEGER, allowNull: true },
    // The facilitator shown on the course page (a Faculty member). Null shows the
    // general "School of Events Africa" card.
    facultyId: { type: DataTypes.UUID, allowNull: true },
    // The readable part of the course link: /courses/<slug>. Made from the title
    // once (renaming a course does not break shared links); the team can edit it.
    slug: { type: DataTypes.STRING, allowNull: true, unique: true },
  },
  { tableName: "courses", timestamps: true },
);

/** A slug made from `base` that no other course uses. */
export async function uniqueCourseSlug(base, exceptId = null, transaction) {
  const root = slugify(base);
  for (let n = 1; n < 500; n += 1) {
    const candidate = n === 1 ? root : `${root}-${n}`;
    const clash = await Course.findOne({ where: { slug: candidate }, attributes: ["id"], transaction });
    if (!clash || clash.id === exceptId) return candidate;
  }
  return `${root}-${Date.now()}`;
}

Course.beforeCreate(async (course, options) => {
  if (!course.slug) course.slug = await uniqueCourseSlug(course.title, null, options?.transaction);
});

/** Gives every course without one a readable link (run on deploy). */
export async function ensureCourseSlugs() {
  const missing = await Course.findAll({ where: { slug: null }, order: [["createdAt", "ASC"]] });
  for (const course of missing) {
    course.slug = await uniqueCourseSlug(course.title, course.id);
    await course.save({ fields: ["slug"] });
  }
  return missing.length;
}

export const setupCourseAssociations = (User) => {
  Course.belongsTo(User, { foreignKey: "createdBy", as: "instructor" });
};

export default Course;
