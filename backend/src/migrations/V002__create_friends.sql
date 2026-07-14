-- V002: Friend requests and materialized friendships
CREATE TABLE friend_requests (
  id           BIGINT       NOT NULL AUTO_INCREMENT,
  requester_id CHAR(36)     NOT NULL,
  addressee_id CHAR(36)     NOT NULL,
  status       ENUM('pending','accepted','declined','blocked') NOT NULL DEFAULT 'pending',
  created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_pair (requester_id, addressee_id),
  KEY idx_addressee_status (addressee_id, status),
  KEY idx_requester_status (requester_id, status),
  CONSTRAINT fk_fr_requester FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_fr_addressee FOREIGN KEY (addressee_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Materialized friendship (both directions) for O(1) friend lookup
-- Kept in sync by application logic on friend_request acceptance
CREATE TABLE friendships (
  user_id    CHAR(36)  NOT NULL,
  friend_id  CHAR(36)  NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, friend_id),
  KEY idx_friend_id (friend_id),
  CONSTRAINT fk_fs_user   FOREIGN KEY (user_id)   REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_fs_friend FOREIGN KEY (friend_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
