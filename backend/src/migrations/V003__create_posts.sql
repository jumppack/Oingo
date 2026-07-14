-- V003: Posts with spatial location
CREATE TABLE posts (
  id         BIGINT       NOT NULL AUTO_INCREMENT,
  author_id  CHAR(36)     NOT NULL,
  content    VARCHAR(2000) DEFAULT NULL,
  location   POINT        NOT NULL COMMENT 'SRID 4326 (WGS84) — stored as POINT(lng, lat)',
  visibility ENUM('everyone','friends','custom') NOT NULL DEFAULT 'friends',
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  SPATIAL INDEX idx_location (location),
  KEY idx_author_created (author_id, created_at),
  KEY idx_visibility_created (visibility, created_at),
  CONSTRAINT fk_post_author FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Note: MySQL 8 requires location column to have explicit SRID on insert:
-- ST_SRID(POINT(lng, lat), 4326)
-- Without SRID 4326, ST_Distance_Sphere will fail.
-- The SPATIAL INDEX requires all values to have a defined SRID; mixed SRID = error.

-- Explicit allow-list for visibility = 'custom'
CREATE TABLE post_allowed_viewers (
  post_id  BIGINT   NOT NULL,
  user_id  CHAR(36) NOT NULL,
  PRIMARY KEY (post_id, user_id),
  KEY idx_user_id (user_id),
  CONSTRAINT fk_pav_post FOREIGN KEY (post_id)  REFERENCES posts(id) ON DELETE CASCADE,
  CONSTRAINT fk_pav_user FOREIGN KEY (user_id)  REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
