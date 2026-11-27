package com.wadnexus.user;

import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface UserRepository extends JpaRepository<User, Long>{
	// Spring Data JPA will automatically create a SQL query in the background based on the method name!
    // This method will check if such a user already exists when trying to log in.
    Optional<User> findByUsername(String username);
}
