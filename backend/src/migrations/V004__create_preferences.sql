-- V004: User preferences and custom viewer allow-lists
CREATE TABLE user_preferences (
  user_id          CHAR(36)    NOT NULL,
  visibility_scope ENUM('everyone','friends','custom') NOT NULL DEFAULT 'friends',
  radius_miles     DECIMAL(6,2) NOT NULL DEFAULT 5.00,
  notifications_on BOOLEAN     NOT NULL DEFAULT TRUE,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_up_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Viewer-level allow-list: "whose posts do I want to see?"
-- Used when user's visibility_scope = 'custom'
-- Separate from post-level post_allowed_viewers
CREATE TABLE viewer_allowed_authors (
  viewer_id CHAR(36) NOT NULL,
  author_id CHAR(36) NOT NULL,
  PRIMARY KEY (viewer_id, author_id),
  KEY idx_author_id (author_id),
  CONSTRAINT fk_vaa_viewer FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_vaa_author FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
