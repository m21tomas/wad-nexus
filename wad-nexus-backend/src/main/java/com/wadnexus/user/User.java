package com.wadnexus.user;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import com.wadnexus.article.ArticleComment;

import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.OneToMany;
import jakarta.persistence.Table;

@Entity
@Table(name = "users")
public class User {
	@Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private String username;
    private String email;

    @ElementCollection
    @CollectionTable(
        name = "user_ip_addresses", // Will create an extra table in background
        joinColumns = @JoinColumn(name = "user_id") // Relation with this user
    )
    @Column(name = "ip_address")
    private Set<String> ipAddresses = new HashSet<>(); // Using set to avoid dublicate IPs
    
    @OneToMany(mappedBy = "user")
    private List<ArticleComment> articleComments = new ArrayList<>();

    public User() {
    	
    }
    
    public User(Long id, String username, String email, Set<String> ipAddresses) {
		super();
		this.id = id;
		this.username = username;
		this.email = email;
		this.ipAddresses = ipAddresses;
	}
    
    public void addArticleComment(ArticleComment comment) {
        if (this.articleComments == null) {
            this.articleComments = new ArrayList<>();
        }
        this.articleComments.add(comment);
        comment.setUser(this); //Ensure bidirectional relationship in the object
    }

    //An extra method to add a new IP (logics: if an IP is already the set then the set will ignore it)
    public void addIpAddress(String ip) {
        this.ipAddresses.add(ip);
    }

	public Long getId() {
		return id;
	}

	public void setId(Long id) {
		this.id = id;
	}

	public String getUsername() {
		return username;
	}

	public void setUsername(String username) {
		this.username = username;
	}

	public String getEmail() {
		return email;
	}

	public void setEmail(String email) {
		this.email = email;
	}

	public Set<String> getIpAddresses() {
		return ipAddresses;
	}

	public void setIpAddresses(Set<String> ipAddresses) {
		this.ipAddresses = ipAddresses;
	}

}
