package com.wadnexus.file;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface RetroFileRepository extends JpaRepository<RetroFile, Long> {
	// This method will work perfectly for your music player or WAD directory!
    // Give "WAD" and you will only get maps. Give "D00" or "MID" - you will only get music for the player.
    List<RetroFile> findByFileType(String fileType);
}
