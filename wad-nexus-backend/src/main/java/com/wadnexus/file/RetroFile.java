package com.wadnexus.file;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import com.wadnexus.user.User;

import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;

@Entity
@Table(name = "retro_files")
public class RetroFile {
	@Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private String title; // Title of the track or WAD map

    @Column(nullable = false)
    private String fileType; // WAD, MID, DRO, D00

    @Column(nullable = false)
    private String cloudStorageUrl; // Link to the file itself in the Cloudflare R2 repository

    private String author; // Author (Bobby Prince, Chris Huelsbeck ir t.t. - relevant to music)
    
    @Column(columnDefinition = "TEXT")
    private String description; // Map description (relevant for WAD files)

    @Column(nullable = false)
    private LocalDateTime uploadedAt;

    @Column(nullable = false)
    private Long downloadCount = 0L; // Counter (only for WAD files, not for music)

    // Multiple screenshot support via ElementCollection (References to R2)
    @ElementCollection
    @CollectionTable(
        name = "retro_file_screenshots",
        joinColumns = @JoinColumn(name = "retro_file_id")
    )
    @Column(name = "screenshot_url")
    private List<String> screenshotUrls = new ArrayList<>();

    @ManyToOne
    @JoinColumn(name = "uploader_id", nullable = false)
    private User uploader; // Who uploaded (You as admin - music, users - WAD)

    public RetroFile() {
    }

    public RetroFile(String title, String fileType, String cloudStorageUrl, User uploader) {
        this.title = title;
        this.fileType = fileType;
        this.cloudStorageUrl = cloudStorageUrl;
        this.uploader = uploader;
        this.uploadedAt = LocalDateTime.now();
        this.downloadCount = 0L;
    }

    // A helpful method for securely adding an image
    public void addScreenshotUrl(String url) {
        this.screenshotUrls.add(url);
    }

    // Auxiliary method for incrementing the counter
    public void incrementDownloadCount() {
        this.downloadCount++;
    }

	public Long getId() {
		return id;
	}

	public void setId(Long id) {
		this.id = id;
	}

	public String getTitle() {
		return title;
	}

	public void setTitle(String title) {
		this.title = title;
	}

	public String getFileType() {
		return fileType;
	}

	public void setFileType(String fileType) {
		this.fileType = fileType;
	}

	public String getCloudStorageUrl() {
		return cloudStorageUrl;
	}

	public void setCloudStorageUrl(String cloudStorageUrl) {
		this.cloudStorageUrl = cloudStorageUrl;
	}

	public String getAuthor() {
		return author;
	}

	public void setAuthor(String author) {
		this.author = author;
	}

	public String getDescription() {
		return description;
	}

	public void setDescription(String description) {
		this.description = description;
	}

	public LocalDateTime getUploadedAt() {
		return uploadedAt;
	}

	public void setUploadedAt(LocalDateTime uploadedAt) {
		this.uploadedAt = uploadedAt;
	}

	public Long getDownloadCount() {
		return downloadCount;
	}

	public void setDownloadCount(Long downloadCount) {
		this.downloadCount = downloadCount;
	}

	public List<String> getScreenshotUrls() {
		return screenshotUrls;
	}

	public void setScreenshotUrls(List<String> screenshotUrls) {
		this.screenshotUrls = screenshotUrls;
	}

	public User getUploader() {
		return uploader;
	}

	public void setUploader(User uploader) {
		this.uploader = uploader;
	}

}
